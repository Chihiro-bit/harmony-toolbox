export type PageId = 'overview' | 'apps' | 'monitor' | 'tools' | 'hilog' | 'settings'
export type Destination = PageId | 'screen'

export type ThemeMode = 'system' | 'light' | 'dark'

export type LogLevel = 'info' | 'ok' | 'warn' | 'error'

export interface LogEntry {
  id: number
  time: number
  level: LogLevel
  text: string
}

/** 一帧由 HDC 抓取的手机画面 */
export interface ScreenFrame {
  dataUrl: string
  width: number
  height: number
  capturedAt: number
}

export type StreamQuality = 'smooth' | 'balanced' | 'sharp'

export const STREAM_QUALITY_PRESETS: Record<
  StreamQuality,
  {
    label: string
    hint: string
    frameRate: 15 | 30 | 60 | 120
    scale: 1 | 2 | 3 | 4 | 5
    bitRate: number
    iFrameInterval: number
  }
> = {
  smooth: {
    label: '流畅',
    hint: '60 fps · 3× 缩小',
    frameRate: 60,
    scale: 3,
    bitRate: 4_000_000,
    iFrameInterval: 1000
  },
  balanced: {
    label: '均衡',
    hint: '30 fps · 2× 缩小',
    frameRate: 30,
    scale: 2,
    bitRate: 5_000_000,
    iFrameInterval: 2000
  },
  sharp: {
    label: '高清',
    hint: '30 fps · 原始分辨率',
    frameRate: 30,
    scale: 1,
    bitRate: 8_000_000,
    iFrameInterval: 2000
  }
}

export type StreamTransport = 'ws' | 'grpc'

export type StreamTouchAction = 'down' | 'move' | 'up'

export interface StreamStartInfo {
  sessionId: number
  quality: StreamQuality
  transport: StreamTransport
  frameRate: number
  scale: number
  bitRate: number
  displayWidth: number
  displayHeight: number
}

export interface StreamFormat {
  sessionId: number
  codec: string
  description: Uint8Array
}

export interface StreamFrame {
  sessionId: number
  key: boolean
  pts: number
  data: Uint8Array
}

export interface StreamEnded {
  sessionId: number
  message: string
}

export interface HdcTarget {
  serial: string
  transport: string
  status: string
  connected: boolean
}

export interface DeviceBasic {
  serial: string
  model: string
  brand: string
  marketName: string
  softwareVersion: string
  osFullName: string
  osVersion: string
  apiVersion: string
  abi: string
  deviceType: string
  securityPatch: string
}

export interface DeviceState {
  devices: HdcTarget[]
  selected: string | null
  info: DeviceBasic | null
  hdcPath: string | null
  hdcAvailable: boolean
  hdcError: string | null
  infoError: string | null
}

export interface AppSettings {
  theme: ThemeMode
  /** 自定义 hdc.exe 路径，留空时自动检测（优先内置工具） */
  hdcPath: string
}

export interface AppEntry {
  bundleName: string
  label: string
  system: boolean
  versionName: string
  mainAbility: string
  homeCount: number
  /** 最近一次成功启动使用的 ability 参数 */
  launchArg?: string
}

export interface AppsResult {
  serial: string
  apps: AppEntry[]
  scannedAt: number
  fromCache: boolean
  totalLabels: number
  durationMs: number
}

export interface AppsScanProgress {
  serial: string
  phase: 'labels' | 'details'
  done: number
  total: number
}

export interface BatteryInfo {
  capacity: number | null
  charging: boolean
  pluggedType: number | null
  temperature: number | null
  voltageV: number | null
  currentMa: number | null
  healthState: number | null
  technology: string | null
}

export interface MonitorSample {
  serial: string
  time: number
  battery: BatteryInfo
  memoryTotalBytes: number
  memoryUsedBytes: number
  storageTotalBytes: number
  storageUsedBytes: number
  storageFreeBytes: number
  cpuPercent: number | null
  cpuCores: number
  netRxBps: number | null
  netTxBps: number | null
}

export interface FilePick {
  path: string
  name: string
  size: number
}

export interface InstallResult {
  output: string
}

export interface AppInfo {
  name: string
  version: string
  electron: string
  chrome: string
  node: string
}

export interface LogsFetchResult {
  lines: string[]
  fetchedAt: number
}

export interface HdcChoice {
  canceled: boolean
  state: DeviceState
}

export interface SaveResult {
  saved: boolean
  path?: string
}

export interface ToolboxApi {
  // 设备与连接
  getDeviceState: () => Promise<DeviceState>
  refreshDevices: () => Promise<DeviceState>
  selectDevice: (serial: string) => Promise<DeviceState>
  onDeviceState: (cb: (state: DeviceState) => void) => () => void

  // 操作日志
  getLogs: () => Promise<LogEntry[]>
  clearLogs: () => Promise<void>
  openLogDir: () => Promise<void>
  onLog: (cb: (entry: LogEntry) => void) => () => void

  // 设置与 HDC
  getSettings: () => Promise<AppSettings>
  onSettingsChanged: (cb: (settings: AppSettings) => void) => () => void
  saveSettings: (settings: AppSettings) => Promise<AppSettings>
  chooseHdc: () => Promise<HdcChoice>
  resetHdc: () => Promise<DeviceState>
  getAppInfo: () => Promise<AppInfo>
  openDataDir: () => Promise<void>

  // 应用管理
  getApps: (force?: boolean) => Promise<AppsResult>
  launchApp: (bundleName: string) => Promise<void>
  stopApp: (bundleName: string) => Promise<void>
  clearAppCache: (bundleName: string) => Promise<void>
  clearAppData: (bundleName: string) => Promise<void>
  uninstallApp: (bundleName: string) => Promise<void>
  onAppsProgress: (cb: (progress: AppsScanProgress) => void) => () => void
  pickHap: () => Promise<FilePick | null>
  installHap: (localPath: string) => Promise<InstallResult>

  // 屏幕控制
  openCastWindow: () => Promise<void>
  pinCastWindow: (pinned: boolean) => Promise<boolean>
  getScreenFrame: () => Promise<ScreenFrame>
  screenTap: (x: number, y: number) => Promise<void>
  screenSwipe: (x1: number, y1: number, x2: number, y2: number, velocity: number) => Promise<void>
  screenKey: (key: 'Back' | 'Home') => Promise<void>
  screenText: (text: string) => Promise<void>
  saveScreenshot: () => Promise<SaveResult>

  // 高清投屏（H.264 硬件编码 + WebCodecs）
  streamStart: (quality: StreamQuality) => Promise<StreamStartInfo>
  streamBegin: (sessionId: number) => Promise<void>
  streamStop: () => Promise<void>
  streamTouch: (action: StreamTouchAction, x: number, y: number) => Promise<void>
  streamRequestIdr: () => Promise<void>
  onStreamFormat: (cb: (format: StreamFormat) => void) => () => void
  onStreamFrame: (cb: (frame: StreamFrame) => void) => () => void
  onStreamEnded: (cb: (event: StreamEnded) => void) => () => void

  // 电量与性能
  getMonitorHistory: () => Promise<MonitorSample[]>
  sampleMonitor: () => Promise<MonitorSample>

  // 系统日志与导出
  fetchHilog: (lines?: number) => Promise<LogsFetchResult>
  saveTextFile: (content: string, defaultName: string) => Promise<SaveResult>

  // 设备操作
  wakeDevice: () => Promise<void>
  sleepDevice: () => Promise<void>
  rebootDevice: () => Promise<void>

  // 拖拽文件路径
  pathForFile: (file: File) => string
}
