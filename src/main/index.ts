import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, screen, session, shell } from 'electron'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, isAbsolute, join } from 'node:path'
import type {
  AppEntry,
  AppInfo,
  AppSettings,
  AppsResult,
  DeviceBasic,
  DeviceState,
  HdcChoice,
  HdcTarget,
  InstallResult,
  LogLevel,
  MonitorSample,
  SaveResult,
  ScreenFrame,
  ThemeMode
} from '@shared/types'
import { STREAM_QUALITY_PRESETS, type StreamQuality } from '@shared/types'
import { AppsService, abilityCandidates, isSafeBundleName } from './apps'
import { fetchDeviceBasic } from './device'
import { HdcClient } from './hdc'
import { LogBus } from './logbus'
import { MonitorService } from './monitor'
import { captureFrameBuffer, shellQuote, usefulError } from './screen'
import { SettingsStore } from './settings'
import { StreamService } from './stream'

try {
  // 允许通过环境变量指定数据目录，便于便携使用与自动化测试
  const customDataDir = process.env.HARMONY_TOOLBOX_USER_DATA?.trim()
  app.setPath('userData', customDataDir || join(app.getPath('appData'), 'HarmonyToolbox'))
} catch {
  // 使用 Electron 默认 userData 路径
}

let win: BrowserWindow | null = null
let castWindow: BrowserWindow | null = null
let store: SettingsStore
let hdc: HdcClient
let logBus: LogBus
let appsService: AppsService
let monitorService: MonitorService
let streamService: StreamService | null = null
let pollTimer: NodeJS.Timeout | null = null
let quitting = false
let devicesReady = false
let refreshingDevices: Promise<DeviceState> | null = null
let lastHapDir: string | null = null

function frameTempDir(): string {
  const dir = join(app.getPath('userData'), 'tmp')
  mkdirSync(dir, { recursive: true })
  return dir
}

const basicCache = new Map<string, DeviceBasic>()
let deviceState: DeviceState = {
  devices: [],
  selected: null,
  info: null,
  hdcPath: null,
  hdcAvailable: false,
  hdcError: null,
  infoError: null
}

function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

function sendToCast(channel: string, payload: unknown): void {
  if (castWindow && !castWindow.isDestroyed()) castWindow.webContents.send(channel, payload)
}

function log(level: LogLevel, text: string): void {
  logBus?.add(level, text)
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message.replace(/^Error:\s*/, '').trim()
  return String(error)
}

function requireSerial(): string {
  if (!deviceState.selected) {
    throw new Error('未连接鸿蒙手机。请先通过 USB 连接手机，并在手机上允许 USB 调试。')
  }
  return deviceState.selected
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function fileStamp(date = new Date()): string {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function parentWindow(): BrowserWindow | undefined {
  return win && !win.isDestroyed() ? win : undefined
}

async function openDialog(options: Electron.OpenDialogOptions): Promise<Electron.OpenDialogReturnValue> {
  const parent = parentWindow()
  return parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options)
}

async function saveDialog(
  options: Electron.SaveDialogOptions,
  parent = parentWindow()
): Promise<Electron.SaveDialogReturnValue> {
  return parent ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options)
}

function chooseSerial(targets: HdcTarget[], preferred: string | undefined): string | null {
  const connected = targets.filter((target) => target.connected)
  if (preferred && connected.some((target) => target.serial === preferred)) return preferred
  return connected[0]?.serial ?? null
}

function publishDevice(next: DeviceState, force = false): void {
  const previous = deviceState
  deviceState = next
  if (previous.selected !== next.selected) {
    void streamService?.stop().catch(() => {})
  }
  if (previous.selected !== next.selected) {
    if (next.selected) {
      log('ok', `已连接 ${next.info?.marketName || next.info?.model || next.selected}`)
    } else if (previous.selected) {
      log('warn', `设备已断开：${previous.selected}`)
    }
  }
  if (force || JSON.stringify(previous) !== JSON.stringify(next)) {
    send('device:state', next)
    sendToCast('device:state', next)
  }
}

function refreshDevices(manual = false): Promise<DeviceState> {
  if (refreshingDevices) return refreshingDevices
  const job = (async (): Promise<DeviceState> => {
    const bin = hdc.resolve()
    if (!bin) {
      publishDevice(
        {
          devices: [],
          selected: null,
          info: null,
          hdcPath: null,
          hdcAvailable: false,
          hdcError: '没有找到 HDC 工具。请安装 OpenHarmony SDK / DevEco Studio，或在“设置”里手动选择 hdc.exe。',
          infoError: null
        },
        manual
      )
      return deviceState
    }

    let targets: HdcTarget[]
    try {
      targets = await hdc.listTargets()
    } catch (error) {
      publishDevice(
        {
          devices: [],
          selected: null,
          info: null,
          hdcPath: bin,
          hdcAvailable: true,
          hdcError: `HDC 连接检测失败：${errorText(error)}`,
          infoError: null
        },
        manual
      )
      return deviceState
    }

    const preferred = store.get().preferredSerial
    const selected = chooseSerial(targets, preferred)
    if (selected && selected !== preferred) {
      try {
        store.update({ preferredSerial: selected })
      } catch {
        // 偏好保存失败时仍可正常工作
      }
    }

    let info: DeviceBasic | null = null
    let infoError: string | null = null
    if (selected) {
      info = basicCache.get(selected) ?? null
      if (!info) {
        try {
          info = await fetchDeviceBasic(
            (serial, command) => hdc.shell(serial, command, { timeoutMs: 12000 }),
            selected
          )
          basicCache.set(selected, info)
        } catch (error) {
          infoError = `读取设备信息失败：${errorText(error)}`
        }
      }
    }

    publishDevice(
      {
        devices: targets,
        selected,
        info,
        hdcPath: bin,
        hdcAvailable: true,
        hdcError: null,
        infoError
      },
      manual
    )
    return deviceState
  })().finally(() => {
    refreshingDevices = null
    devicesReady = true
  })
  refreshingDevices = job
  return job
}

function applyTheme(mode: ThemeMode): void {
  nativeTheme.themeSource = mode
  for (const target of [win, castWindow]) {
    if (!target || target.isDestroyed()) continue
    const dark = nativeTheme.shouldUseDarkColors
    try {
      target.setTitleBarOverlay({
        color: '#00000000',
        symbolColor: dark ? '#e8ebf2' : '#2a3040',
        height: 40
      })
    } catch {
      // 非 Windows 平台可能不支持标题栏覆盖
    }
    target.setBackgroundColor(dark ? '#141821' : '#f3f5f9')
  }
}

function castBounds(): Electron.Rectangle {
  const workArea = win ? screen.getDisplayMatching(win.getBounds()).workArea : screen.getPrimaryDisplay().workArea
  const height = Math.min(900, workArea.height - 32)
  const width = Math.max(320, Math.round((height - 92) * 9 / 20))
  return {
    width,
    height,
    x: workArea.x + workArea.width - width - 16,
    y: workArea.y + Math.round((workArea.height - height) / 2)
  }
}

function createToolWindow(cast: boolean): BrowserWindow {
  const dark = nativeTheme.shouldUseDarkColors
  const iconPath = app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(app.getAppPath(), 'build', 'icon.png')
  const target = new BrowserWindow({
    ...(cast
      ? { ...castBounds(), minWidth: 320, minHeight: 400 }
      : { width: 1280, height: 850, minWidth: 1060, minHeight: 700 }),
    show: false,
    title: cast ? '屏幕控制 · 鸿蒙工具箱' : '鸿蒙工具箱',
    icon: existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: dark ? '#141821' : '#f3f5f9',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: dark ? '#e8ebf2' : '#2a3040',
      height: 40
    },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      backgroundThrottling: !cast,
      nodeIntegration: false,
      spellcheck: false
    }
  })
  target.once('ready-to-show', () => target.show())
  target.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  target.webContents.on('will-navigate', (event, url) => {
    const current = target.webContents.getURL()
    if (current && url !== current) event.preventDefault()
  })
  return target
}

function loadRenderer(target: BrowserWindow, hash = ''): Promise<void> {
  if (process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL)
    url.hash = hash
    return target.loadURL(url.href)
  }
  return target.loadFile(join(__dirname, '../renderer/index.html'), { hash })
}

function createWindow(): void {
  Menu.setApplicationMenu(null)
  win = createToolWindow(false)
  win.on('closed', () => {
    win = null
    castWindow?.close()
  })
  logBus.setSender((entry) => send('log', entry))
  void loadRenderer(win)
}

async function openCastWindow(): Promise<void> {
  if (castWindow && !castWindow.isDestroyed()) {
    if (castWindow.isMinimized()) castWindow.restore()
    castWindow.show()
    castWindow.focus()
    return
  }
  const target = createToolWindow(true)
  castWindow = target
  target.on('closed', () => {
    if (castWindow !== target) return
    castWindow = null
    void streamService?.stop().catch(() => {})
  })
  target.webContents.on('render-process-gone', () => target.destroy())
  try {
    await loadRenderer(target, 'cast')
  } catch (error) {
    if (target.isDestroyed()) return
    target.destroy()
    throw error
  }
}

// ───────────────────────────── IPC 辅助 ─────────────────────────────

function coord(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`参数无效：${label}`)
  const rounded = Math.round(value)
  if (rounded < 0 || rounded > 30000) throw new Error(`参数超出范围：${label}`)
  return rounded
}

function assertUiOk(output: string, fallback: string): void {
  if (/No Error/i.test(output) || output.trim() === '') return
  const cleaned = output.replace(/No Error/gi, '')
  if (/(error|fail|invalid|missing parameter|incorrect|not found|denied|not support|usage)/i.test(cleaned)) {
    throw new Error(usefulError(cleaned, fallback))
  }
}

function assertShellOk(output: string, fallback: string): void {
  if (/No Error/i.test(output)) return
  if (/(fail|error|denied|permission|not allowed|invalid|unsupported|not support|usage|unknown)/i.test(output)) {
    throw new Error(usefulError(output, fallback))
  }
}

async function lookupApp(serial: string, bundleName: string): Promise<AppEntry> {
  if (!isSafeBundleName(bundleName)) throw new Error('应用包名无效。')
  const result = await appsService.getApps(serial, false)
  const entry = result.apps.find((app) => app.bundleName === bundleName)
  if (!entry) throw new Error('未找到该应用，请刷新应用列表后重试。')
  return entry
}

async function runBundleCommand(
  serial: string,
  bundleName: string,
  command: string,
  actionName: string,
  successText: string
): Promise<void> {
  const entry = await lookupApp(serial, bundleName)
  const output = await hdc.shell(serial, command, { timeoutMs: 20000 })
  if (!/success/i.test(output)) {
    const message = usefulError(output, `${actionName}失败。`)
    log('error', `${actionName}「${entry.label}」失败：${message}`)
    throw new Error(message)
  }
  log('ok', `${successText}「${entry.label}」`)
}

async function withFrameLock<T>(work: () => Promise<T>): Promise<T> {
  const previous = frameTail
  let release!: () => void
  frameTail = new Promise<void>((resolve) => {
    release = resolve
  })
  await previous.catch(() => {})
  try {
    return await work()
  } finally {
    release()
  }
}

let frameTail: Promise<void> = Promise.resolve()

// ───────────────────────────── IPC 注册 ─────────────────────────────

function registerIpc(): void {
  // 设备
  ipcMain.handle('device:get', async () => {
    if (!devicesReady) return refreshDevices(false)
    return deviceState
  })
  ipcMain.handle('device:refresh', async () => {
    const state = await refreshDevices(true)
    if (state.selected) log('info', `设备连接正常：${state.info?.marketName || state.info?.model || state.selected}`)
    else if (state.hdcError) log('error', state.hdcError)
    else log('info', '未检测到鸿蒙设备。')
    return state
  })
  ipcMain.handle('device:select', async (_event, serial: unknown) => {
    if (typeof serial !== 'string' || !serial.trim()) throw new Error('设备标识无效。')
    const targetSerial = serial.trim()
    if (!deviceState.devices.some((target) => target.serial === targetSerial)) {
      throw new Error('所选设备已不在连接列表中，请刷新后重试。')
    }
    if (!deviceState.devices.some((target) => target.serial === targetSerial && target.connected)) {
      throw new Error('所选设备当前不在线。')
    }
    if (refreshingDevices) await refreshingDevices.catch(() => {})
    store.update({ preferredSerial: targetSerial })
    const state = await refreshDevices(true)
    log('info', `已切换设备：${state.info?.marketName || targetSerial}`)
    return state
  })

  // 操作日志
  ipcMain.handle('logs:get', async () => logBus.getEntries())
  ipcMain.handle('logs:clear', async () => {
    logBus.clear()
  })
  ipcMain.handle('logs:openDir', async () => {
    const dir = logBus.getDir()
    if (!dir) return
    mkdirSync(dir, { recursive: true })
    const error = await shell.openPath(dir)
    if (error) throw new Error(error)
  })

  // 设置 / HDC
  ipcMain.handle('settings:get', async (): Promise<AppSettings> => store.publicSettings())
  ipcMain.handle('settings:save', async (_event, incoming: Partial<AppSettings>) => {
    const theme = incoming?.theme
    if (theme !== 'system' && theme !== 'light' && theme !== 'dark') throw new Error('主题设置无效。')
    store.update({ theme })
    applyTheme(theme)
    sendToCast('settings:changed', store.publicSettings())
    return store.publicSettings()
  })
  ipcMain.handle('hdc:choose', async (): Promise<HdcChoice> => {
    const result = await openDialog({
      title: '选择 hdc.exe',
      properties: ['openFile'],
      filters:
        process.platform === 'win32'
          ? [{ name: 'HDC 工具', extensions: ['exe'] }]
          : [{ name: 'HDC 工具', extensions: ['*'] }]
    })
    if (result.canceled || !result.filePaths[0]) return { canceled: true, state: deviceState }
    const file = result.filePaths[0]
    if (!existsSync(file) || !statSync(file).isFile()) throw new Error('所选文件不存在。')
    if (process.platform === 'win32' && basename(file).toLowerCase() !== 'hdc.exe') {
      throw new Error('请选择 hdc.exe。')
    }
    store.update({ hdcPath: file })
    hdc.setOverride(file)
    log('info', `已选择 HDC 工具：${file}`)
    const state = await refreshDevices(true)
    return { canceled: false, state }
  })
  ipcMain.handle('hdc:reset', async (): Promise<DeviceState> => {
    store.update({ hdcPath: '' })
    hdc.setOverride('')
    log('info', '已恢复自动检测 HDC 工具。')
    return refreshDevices(true)
  })
  ipcMain.handle('app:info', async (): Promise<AppInfo> => ({
    name: '鸿蒙工具箱',
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node
  }))
  ipcMain.handle('shell:openDataDir', async () => {
    const dir = app.getPath('userData')
    mkdirSync(dir, { recursive: true })
    const error = await shell.openPath(dir)
    if (error) throw new Error(error)
  })

  // 应用管理
  ipcMain.handle('apps:get', async (_event, force?: unknown): Promise<AppsResult> => {
    const serial = requireSerial()
    const result = await appsService.getApps(serial, Boolean(force))
    if (force) log('info', `应用列表刷新完成：可启动 ${result.apps.length} 个。`)
    return result
  })
  ipcMain.handle('apps:launch', async (_event, bundleName: unknown) => {
    if (typeof bundleName !== 'string' || !isSafeBundleName(bundleName)) throw new Error('应用包名无效。')
    const serial = requireSerial()
    const entry = await lookupApp(serial, bundleName)
    const candidates = abilityCandidates(entry)
    if (candidates.length === 0) {
      throw new Error('该应用没有提供给 HDC 的启动入口，无法从工具箱打开。')
    }
    let lastOutput = ''
    for (const candidate of candidates) {
      const output = await hdc.shell(serial, `aa start -a ${candidate} -b ${entry.bundleName}`, { timeoutMs: 15000 })
      if (/start ability successfully/i.test(output)) {
        entry.launchArg = candidate
        log('ok', `已打开「${entry.label}」`)
        return
      }
      lastOutput = output
    }
    const message = usefulError(lastOutput, '启动应用失败。')
    log('error', `打开「${entry.label}」失败：${message}`)
    throw new Error(message)
  })
  ipcMain.handle('apps:stop', async (_event, bundleName: unknown) => {
    if (typeof bundleName !== 'string' || !isSafeBundleName(bundleName)) throw new Error('应用包名无效。')
    await runBundleCommand(requireSerial(), bundleName, `aa force-stop ${bundleName}`, '强行停止', '已强行停止')
  })
  ipcMain.handle('apps:clearCache', async (_event, bundleName: unknown) => {
    if (typeof bundleName !== 'string' || !isSafeBundleName(bundleName)) throw new Error('应用包名无效。')
    await runBundleCommand(requireSerial(), bundleName, `bm clean -n ${bundleName} -c`, '清除缓存', '已清除缓存')
  })
  ipcMain.handle('apps:clearData', async (_event, bundleName: unknown) => {
    if (typeof bundleName !== 'string' || !isSafeBundleName(bundleName)) throw new Error('应用包名无效。')
    const serial = requireSerial()
    const entry = await lookupApp(serial, bundleName)
    if (entry.system) throw new Error('为保护系统应用，只支持清理它的缓存，不支持清除数据。')
    await runBundleCommand(serial, bundleName, `bm clean -n ${bundleName} -d`, '清除数据', '已清除应用数据')
  })
  ipcMain.handle('apps:uninstall', async (_event, bundleName: unknown) => {
    if (typeof bundleName !== 'string' || !isSafeBundleName(bundleName)) throw new Error('应用包名无效。')
    const serial = requireSerial()
    const entry = await lookupApp(serial, bundleName)
    if (entry.system) throw new Error('为保护系统应用，工具箱只允许卸载第三方应用。')
    const output = await hdc.shell(serial, `bm uninstall -n ${bundleName}`, { timeoutMs: 30000 })
    if (!/success/i.test(output)) {
      const message = usefulError(output, '卸载应用失败。')
      log('error', `卸载「${entry.label}」失败：${message}`)
      throw new Error(message)
    }
    log('ok', `已卸载「${entry.label}」`)
    appsService.invalidate(serial)
  })
  ipcMain.handle('dialog:pickHap', async () => {
    const result = await openDialog({
      title: '选择鸿蒙应用包',
      defaultPath: lastHapDir && existsSync(lastHapDir) ? lastHapDir : undefined,
      properties: ['openFile'],
      filters: [
        { name: '鸿蒙应用包', extensions: ['hap', 'hsp', 'app'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
    const file = result.filePaths[0]
    if (result.canceled || !file) return null
    const stat = statSync(file)
    if (!stat.isFile()) throw new Error('所选路径不是文件。')
    lastHapDir = join(file, '..')
    return { path: file, name: basename(file), size: stat.size }
  })
  ipcMain.handle('apps:install', async (_event, localPath: unknown): Promise<InstallResult> => {
    if (typeof localPath !== 'string' || !localPath.trim()) throw new Error('安装包路径无效。')
    const file = localPath.trim()
    if (!isAbsolute(file)) throw new Error('请使用安装包的完整路径。')
    const ext = extname(file).toLowerCase()
    if (!['.hap', '.hsp', '.app'].includes(ext)) throw new Error('仅支持 .hap、.hsp 和 .app 安装包。')
    if (!existsSync(file) || !statSync(file).isFile()) throw new Error('安装包文件不存在。')
    const size = statSync(file).size
    if (size <= 0) throw new Error('安装包是空文件。')
    const serial = requireSerial()
    const name = basename(file)
    log('info', `开始安装 ${name}（${(size / 1024 / 1024).toFixed(2)} MB）…`)
    const result = await hdc.install(serial, file)
    const output = result.output
    const failed = /(install failed|failed to install|error:|\[fail\])/i.test(output)
    if (!/success/i.test(output) || failed) {
      const message = usefulError(output, '安装失败，请确认 HAP 已签名且与手机系统兼容。')
      log('error', `安装 ${name} 失败：${message}`)
      throw new Error(message)
    }
    log('ok', `已安装 ${name}`)
    appsService.invalidate(serial)
    return { output: output || '安装完成' }
  })
  // 屏幕控制
  ipcMain.handle('cast:open', openCastWindow)
  ipcMain.handle('cast:pin', (event, pinned: unknown) => {
    if (!castWindow || event.sender !== castWindow.webContents || typeof pinned !== 'boolean') {
      throw new Error('投屏窗口不可用。')
    }
    // Windows 下默认 floating 层级可能仍被普通窗口遮挡。
    castWindow.setAlwaysOnTop(pinned, 'pop-up-menu')
    return castWindow.isAlwaysOnTop()
  })
  ipcMain.handle('screen:frame', async (): Promise<ScreenFrame> => {
    const serial = requireSerial()
    return withFrameLock(async () => {
      const frame = await captureFrameBuffer(hdc, serial, frameTempDir())
      return {
        dataUrl: `data:image/jpeg;base64,${frame.buffer.toString('base64')}`,
        width: frame.width,
        height: frame.height,
        capturedAt: Date.now()
      }
    })
  })
  ipcMain.handle('screen:tap', async (_event, x: unknown, y: unknown) => {
    const serial = requireSerial()
    const output = await hdc.shell(serial, `uitest uiInput click ${coord(x, 'x')} ${coord(y, 'y')}`, { timeoutMs: 10000 })
    assertUiOk(output, '点击操作失败。')
  })
  ipcMain.handle('screen:swipe', async (_event, x1: unknown, y1: unknown, x2: unknown, y2: unknown, velocity: unknown) => {
    const serial = requireSerial()
    const speed =
      typeof velocity === 'number' && Number.isFinite(velocity) ? Math.max(200, Math.min(40000, Math.round(velocity))) : 800
    const command = `uitest uiInput swipe ${coord(x1, '起点 x')} ${coord(y1, '起点 y')} ${coord(x2, '终点 x')} ${coord(y2, '终点 y')} ${speed}`
    const output = await hdc.shell(serial, command, { timeoutMs: 10000 })
    assertUiOk(output, '滑动操作失败。')
  })
  ipcMain.handle('screen:key', async (_event, key: unknown) => {
    if (key !== 'Back' && key !== 'Home') throw new Error('不支持的按键。')
    const output = await hdc.shell(requireSerial(), `uitest uiInput keyEvent ${key}`, { timeoutMs: 10000 })
    assertUiOk(output, '按键操作失败。')
  })
  ipcMain.handle('screen:text', async (_event, value: unknown) => {
    if (typeof value !== 'string') throw new Error('文字内容无效。')
    const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
    if (!text) throw new Error('请输入要发送的文字。')
    if (text.length > 300) throw new Error('一次最多发送 300 个字符。')
    const output = await hdc.shell(requireSerial(), `uitest uiInput text ${shellQuote(text)}`, { timeoutMs: 10000 })
    assertUiOk(output, '发送文字失败。')
  })
  ipcMain.handle('screen:saveScreenshot', async (event): Promise<SaveResult> => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    const serial = requireSerial()
    const frame = await withFrameLock(() => captureFrameBuffer(hdc, serial, frameTempDir()))
    if (!owner || owner.isDestroyed()) return { saved: false }
    const folder = join(app.getPath('pictures'), '鸿蒙工具箱')
    mkdirSync(folder, { recursive: true })
    const result = await saveDialog({
      title: '保存截图',
      defaultPath: join(folder, `鸿蒙截图-${fileStamp()}.jpg`),
      filters: [
        { name: 'JPEG 图片', extensions: ['jpg', 'jpeg'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }, owner)
    if (result.canceled || !result.filePath) return { saved: false }
    const target = extname(result.filePath) ? result.filePath : `${result.filePath}.jpg`
    writeFileSync(target, frame.buffer)
    log('ok', `截图已保存：${target}`)
    return { saved: true, path: target }
  })

  // 高清投屏（H.264 硬件编码，WebCodecs 解码）
  ipcMain.handle('stream:start', async (_event, quality: unknown) => {
    if (typeof quality !== 'string' || !Object.prototype.hasOwnProperty.call(STREAM_QUALITY_PRESETS, quality)) {
      throw new Error('投屏画质选项无效。')
    }
    const serial = requireSerial()
    if (!streamService) throw new Error('高清投屏组件尚未初始化。')
    try {
      return await streamService.start(serial, quality as StreamQuality)
    } catch (error) {
      const message = errorText(error)
      log('warn', `高清投屏启动失败，改用抓帧模式：${message}`)
      throw new Error(message)
    }
  })
  ipcMain.handle('stream:begin', async (_event, sessionId: unknown) => {
    if (typeof sessionId !== 'number' || !Number.isFinite(sessionId)) throw new Error('投屏会话无效。')
    if (!streamService) throw new Error('高清投屏组件尚未初始化。')
    await streamService.begin(sessionId)
  })
  ipcMain.handle('stream:stop', async () => {
    await streamService?.stop()
  })
  ipcMain.handle('stream:touch', async (_event, action: unknown, x: unknown, y: unknown) => {
    if (action !== 'down' && action !== 'move' && action !== 'up') throw new Error('触摸动作无效。')
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error('触摸坐标无效。')
    }
    if (!streamService) throw new Error('高清投屏尚未连接。')
    await streamService.touch(action, Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y)))
  })
  ipcMain.handle('stream:requestIdr', async () => {
    await streamService?.requestIdr()
  })

  // 性能
  ipcMain.handle('monitor:history', async (): Promise<MonitorSample[]> => {
    const serial = deviceState.selected
    return serial ? monitorService.historyFor(serial) : []
  })
  ipcMain.handle('monitor:sample', async (): Promise<MonitorSample> => monitorService.sample(requireSerial()))

  // 系统日志
  ipcMain.handle('hilog:fetch', async (_event, requested?: unknown) => {
    const count = Math.max(20, Math.min(1000, Math.floor(Number(requested) || 400)))
    const serial = requireSerial()
    const output = await hdc.shell(serial, `hilog -x | tail -n ${count}`, {
      timeoutMs: 25000,
      maxBuffer: 16 * 1024 * 1024
    })
    const lines = output
      .split(/\r?\n/)
      .map((line) => line.replace(/\r$/, ''))
      .filter((line) => line.trim().length > 0)
    if (lines.length <= 3 && /Mutlti commands|\[CODE:|^usage:/i.test(lines.join('\n'))) {
      throw new Error('读取系统日志失败，请确认设备支持 hilog。')
    }
    return { lines, fetchedAt: Date.now() }
  })
  ipcMain.handle('files:saveText', async (_event, content: unknown, defaultName: unknown): Promise<SaveResult> => {
    if (typeof content !== 'string') throw new Error('导出内容无效。')
    if (Buffer.byteLength(content, 'utf8') > 8 * 1024 * 1024) throw new Error('导出内容过大（最多 8 MB）。')
    const rawName = typeof defaultName === 'string' && defaultName.trim() ? basename(defaultName) : `harmony-export-${fileStamp()}.txt`
    const safeName = rawName.replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || `harmony-export-${fileStamp()}.txt`
    const docs = app.getPath('documents')
    const result = await saveDialog({
      title: '导出文件',
      defaultPath: existsSync(docs) ? join(docs, safeName) : safeName,
      filters: [
        { name: '文本文件', extensions: ['txt', 'log'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
    if (result.canceled || !result.filePath) return { saved: false }
    const target = extname(result.filePath) ? result.filePath : `${result.filePath}.txt`
    writeFileSync(target, content, 'utf8')
    log('ok', `已导出文件：${target}`)
    return { saved: true, path: target }
  })

  // 设备操作
  ipcMain.handle('tools:wake', async () => {
    const serial = requireSerial()
    const output = await hdc.shell(serial, 'power-shell wakeup', { timeoutMs: 10000 })
    assertShellOk(output, '唤醒屏幕失败。')
    log('ok', '已发送唤醒屏幕指令')
  })
  ipcMain.handle('tools:sleep', async () => {
    const serial = requireSerial()
    const output = await hdc.shell(serial, 'power-shell suspend', { timeoutMs: 10000 })
    assertShellOk(output, '关闭屏幕失败。')
    log('ok', '已发送关闭屏幕指令')
  })
  ipcMain.handle('tools:reboot', async () => {
    const serial = requireSerial()
    const result = await hdc.targetBoot(serial)
    const output = result.output
    if (!/No Error/i.test(output) && /(fail|error|denied|permission|unsupported|not support|usage)/i.test(output)) {
      throw new Error(usefulError(output, '重启设备失败。'))
    }
    log('warn', '已发送重启指令，手机将暂时断开连接')
  })
}

// ───────────────────────────── 生命周期 ─────────────────────────────

async function bootstrap(): Promise<void> {
  const userData = app.getPath('userData')
  mkdirSync(userData, { recursive: true })
  store = new SettingsStore(join(userData, 'settings.json'))
  hdc = new HdcClient(store.get().hdcPath)
  logBus = new LogBus()
  await logBus.init(join(userData, 'logs'))
  monitorService = new MonitorService(hdc)
  streamService = new StreamService(
    hdc,
    sendToCast,
    (text) => log('warn', text)
  )
  appsService = new AppsService(
    hdc,
    join(userData, 'cache'),
    (progress) => send('apps:progress', progress),
    (text, level) => log(level, text)
  )

  nativeTheme.themeSource = store.get().theme
  registerIpc()
  createWindow()
  applyTheme(store.get().theme)
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))

  void refreshDevices(false)
  pollTimer = setInterval(() => {
    if (!quitting && !refreshingDevices) void refreshDevices(false)
  }, 3000)
}

app.whenReady().then(async () => {
  try {
    await bootstrap()
  } catch (error) {
    console.error('[harmony-toolbox] bootstrap failed:', error)
    dialog.showErrorBox('鸿蒙工具箱启动失败', errorText(error))
    app.quit()
  }
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && store && logBus) createWindow()
})

app.on('before-quit', (event) => {
  if (quitting) return
  quitting = true
  if (pollTimer) clearInterval(pollTimer)
  if (streamService) {
    // Give the casting session a moment to remove its device daemon and fport before exit.
    event.preventDefault()
    const stop = streamService.stop().catch(() => {})
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, 2500))
    void Promise.race([stop, timeout]).finally(() => app.quit())
  }
})

app.on('window-all-closed', () => {
  app.quit()
})
