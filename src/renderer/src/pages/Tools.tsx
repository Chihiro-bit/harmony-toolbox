import {
  useEffect,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode
} from 'react'
import {
  Camera,
  FolderOpen,
  Moon,
  Package,
  Power,
  RefreshCw,
  ScrollText,
  Sun,
  Upload,
  Wrench
} from 'lucide-react'
import type { FilePick } from '@shared/types'
import { cn, errText, formatBytes } from '../lib'
import { useApp } from '../state'
import { Badge, Callout, DeviceMissing, PageHeader, Spinner, useUi } from '../ui'

const HAP_EXTENSIONS = ['.hap', '.hsp', '.app']

function extensionOf(path: string): string {
  const index = path.lastIndexOf('.')
  return index >= 0 ? path.slice(index).toLowerCase() : ''
}

export default function ToolsPage(): ReactNode {
  const app = useApp()
  const { toast, confirm } = useUi()
  const selected = app.device?.selected ?? null
  const hasDevice = Boolean(selected && app.device?.info)
  const activeSerial = hasDevice ? selected : null

  const [hap, setHap] = useState<FilePick | null>(null)
  const [picking, setPicking] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [installError, setInstallError] = useState<string | null>(null)
  const [installOutput, setInstallOutput] = useState<string | null>(null)
  const [powerBusy, setPowerBusy] = useState<'wake' | 'sleep' | 'reboot' | null>(null)
  const [shotBusy, setShotBusy] = useState(false)
  const [logBusy, setLogBusy] = useState(false)

  useEffect(() => {
    setHap(null)
    setInstallError(null)
    setInstallOutput(null)
  }, [activeSerial])

  if (!hasDevice) {
    return (
      <>
        <PageHeader title="系统工具" desc="安装 HAP、截屏以及管理屏幕电源与重启" />
        <DeviceMissing />
      </>
    )
  }

  const pickHap = async (): Promise<void> => {
    setPicking(true)
    try {
      const file = await window.toolbox.pickHap()
      if (file) {
        setHap(file)
        setInstallError(null)
        setInstallOutput(null)
      }
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setPicking(false)
    }
  }

  const acceptDrop = (event: ReactDragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    setDragActive(false)
    if (installing) return
    const file = event.dataTransfer.files?.[0]
    if (!file) return
    const filePath = window.toolbox.pathForFile(file)
    if (!filePath) {
      toast('没有读取到文件的完整路径，请改用“选择安装包”。', 'error')
      return
    }
    if (!HAP_EXTENSIONS.includes(extensionOf(filePath))) {
      toast('仅支持 .hap、.hsp 和 .app 安装包。', 'error')
      return
    }
    setHap({ path: filePath, name: file.name || filePath.split(/[\\/]/).pop() || filePath, size: file.size })
    setInstallError(null)
    setInstallOutput(null)
  }

  const install = async (): Promise<void> => {
    if (!hap || installing) return
    setInstalling(true)
    setInstallError(null)
    setInstallOutput(null)
    try {
      const result = await window.toolbox.installHap(hap.path)
      setInstallOutput(result.output)
      toast(`已安装 ${hap.name}`, 'ok')
    } catch (caught) {
      const message = errText(caught)
      setInstallError(message)
      toast(message, 'error')
    } finally {
      setInstalling(false)
    }
  }

  const runPower = async (kind: 'wake' | 'sleep'): Promise<void> => {
    if (powerBusy) return
    setPowerBusy(kind)
    try {
      if (kind === 'wake') {
        await window.toolbox.wakeDevice()
        toast('已发送唤醒屏幕指令', 'ok')
      } else {
        await window.toolbox.sleepDevice()
        toast('已发送关闭屏幕指令', 'ok')
      }
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setPowerBusy(null)
    }
  }

  const reboot = async (): Promise<void> => {
    if (powerBusy) return
    const ok = await confirm({
      title: '重启手机？',
      message: '重启会中断当前正在进行的应用操作和屏幕控制，手机将在重启完成后自动重新连接。',
      detail: app.device?.info?.marketName || app.device?.selected || undefined,
      confirmText: '重启手机',
      tone: 'danger'
    })
    if (!ok) return
    setPowerBusy('reboot')
    try {
      await window.toolbox.rebootDevice()
      toast('已发送重启指令，设备将暂时断开连接', 'ok')
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setPowerBusy(null)
    }
  }

  const saveScreenshot = async (): Promise<void> => {
    if (shotBusy) return
    setShotBusy(true)
    try {
      const result = await window.toolbox.saveScreenshot()
      if (result.saved) toast(`截图已保存：${result.path}`, 'ok')
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setShotBusy(false)
    }
  }

  const openLogDir = async (): Promise<void> => {
    if (logBusy) return
    setLogBusy(true)
    try {
      await window.toolbox.openLogDir()
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setLogBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title="系统工具"
        desc="安装 HAP、截屏以及管理屏幕电源与重启"
        actions={<Badge tone="info">全部操作通过 HDC 完成</Badge>}
      />

      <div className="tools-grid">
        <section className="card tool-card">
          <div className="tool-head">
            <span className="tool-icon">
              <Upload size={20} />
            </span>
            <div>
              <h2>安装应用包</h2>
              <p>把 HAP / HSP 安装包发送到手机并覆盖安装</p>
            </div>
          </div>

          <div
            role="button"
            tabIndex={0}
            className={cn('dropzone', dragActive && 'drag-active', hap && 'has-file')}
            aria-label="选择或拖入安装包"
            onClick={() => {
              if (!installing && !picking) void pickHap()
            }}
            onKeyDown={(event: ReactKeyboardEvent<HTMLDivElement>) => {
              if ((event.key === 'Enter' || event.key === ' ') && !installing && !picking) {
                event.preventDefault()
                void pickHap()
              }
            }}
            onDragEnter={(event) => {
              event.preventDefault()
              if (!installing) setDragActive(true)
            }}
            onDragOver={(event) => {
              event.preventDefault()
              event.dataTransfer.dropEffect = 'copy'
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragActive(false)
            }}
            onDrop={acceptDrop}
          >
            {hap ? (
              <>
                <span className="dropzone-icon file">
                  <Package size={24} />
                </span>
                <strong>{hap.name}</strong>
                <span>{formatBytes(hap.size)} · 点击可重新选择</span>
              </>
            ) : (
              <>
                <span className="dropzone-icon">
                  <Upload size={24} />
                </span>
                <strong>点击选择，或将安装包拖到这里</strong>
                <span>支持 .hap / .hsp / .app</span>
              </>
            )}
          </div>

          <div className="install-actions">
            <button type="button" className="btn btn-primary" disabled={!hap || installing || picking} onClick={() => void install()}>
              {installing ? <Spinner /> : <Upload size={15} />}
              {installing ? '正在安装…' : '安装到手机'}
            </button>
            <button type="button" className="btn btn-secondary" disabled={installing || picking} onClick={() => void pickHap()}>
              {picking ? <Spinner /> : <FolderOpen size={15} />}
              选择安装包
            </button>
            {hap && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={installing}
                onClick={() => {
                  setHap(null)
                  setInstallError(null)
                  setInstallOutput(null)
                }}
              >
                移除
              </button>
            )}
          </div>

          {installing && (
            <div className="install-progress" role="status">
              <div className="progress progress-wide">
                <span className="indeterminate" />
              </div>
              <span>正在通过 HDC 发送并安装，较大安装包需要等待一会儿…</span>
            </div>
          )}
          {installError && (
            <Callout tone="danger">
              <strong>安装失败</strong>
              <p className="callout-strong-text">{installError}</p>
            </Callout>
          )}
          {installOutput && (
            <Callout tone="ok">
              <strong>安装完成</strong>
              <pre className="install-output">{installOutput}</pre>
            </Callout>
          )}
          <p className="tool-hint">
            使用 HDC 的覆盖安装模式（-r）。安装包需要已签名并与手机系统兼容；覆盖安装不会自动清除应用数据。
          </p>
        </section>

        <section className="card tool-card">
          <div className="tool-head">
            <span className="tool-icon">
              <Power size={20} />
            </span>
            <div>
              <h2>设备控制</h2>
              <p>点亮或关闭屏幕，也可以重启手机</p>
            </div>
          </div>

          <div className="tool-list">
            <div className="tool-row">
              <span className="tool-row-icon">
                <Sun size={18} />
              </span>
              <div className="tool-row-text">
                <strong>唤醒屏幕</strong>
                <p>点亮手机屏幕，用于息屏后恢复操作。</p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={powerBusy !== null}
                onClick={() => void runPower('wake')}
              >
                {powerBusy === 'wake' ? <Spinner /> : <Sun size={14} />}
                唤醒
              </button>
            </div>
            <div className="tool-row">
              <span className="tool-row-icon">
                <Moon size={18} />
              </span>
              <div className="tool-row-text">
                <strong>关闭屏幕</strong>
                <p>让手机进入息屏状态，之后可再次唤醒。</p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={powerBusy !== null}
                onClick={() => void runPower('sleep')}
              >
                {powerBusy === 'sleep' ? <Spinner /> : <Moon size={14} />}
                息屏
              </button>
            </div>
            <div className="tool-row">
              <span className="tool-row-icon danger">
                <RefreshCw size={18} />
              </span>
              <div className="tool-row-text">
                <strong>重启手机</strong>
                <p>正常重启设备，重启期间 HDC 连接会短暂断开。</p>
              </div>
              <button
                type="button"
                className="btn btn-danger-outline btn-sm"
                disabled={powerBusy !== null}
                onClick={() => void reboot()}
              >
                {powerBusy === 'reboot' ? <Spinner /> : <RefreshCw size={14} />}
                重启
              </button>
            </div>
          </div>
          <p className="tool-hint">重启完成后，工具箱会在检测到设备重新上线时自动恢复连接，无需重新打开。</p>
        </section>

        <section className="card tool-card">
          <div className="tool-head">
            <span className="tool-icon">
              <Camera size={20} />
            </span>
            <div>
              <h2>快捷截屏</h2>
              <p>抓取手机当前画面并保存到电脑</p>
            </div>
          </div>
          <p className="tool-desc">
            保存一份当前屏幕的 JPEG 图片。保存位置默认为「图片\鸿蒙工具箱」，可以在保存对话框里更改文件名和目录。
          </p>
          <div className="tool-actions">
            <button type="button" className="btn btn-primary" onClick={() => void saveScreenshot()} disabled={shotBusy}>
              {shotBusy ? <Spinner /> : <Camera size={15} />}
              {shotBusy ? '正在截屏…' : '截屏并保存'}
            </button>
          </div>
          <p className="tool-hint">截屏使用与“屏幕控制”相同的 HDC 抓帧方式；手机息屏时请先唤醒并解锁。</p>
        </section>

        <section className="card tool-card">
          <div className="tool-head">
            <span className="tool-icon">
              <ScrollText size={20} />
            </span>
            <div>
              <h2>系统日志</h2>
              <p>查看手机 hilog 日志，定位应用或系统问题</p>
            </div>
          </div>
          <p className="tool-desc">
            在系统日志页可以按级别和关键词筛选日志并导出到电脑；工具箱的操作记录保存在底部日志面板，同时按天写入本地日志目录。
          </p>
          <div className="tool-actions">
            <button type="button" className="btn btn-primary" onClick={() => app.go('hilog')}>
              <ScrollText size={15} />
              查看系统日志
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => void openLogDir()} disabled={logBusy}>
              {logBusy ? <Spinner /> : <FolderOpen size={15} />}
              打开操作日志目录
            </button>
          </div>
          <p className="tool-hint">
            <Wrench size={13} /> 系统日志仅在打开日志页时读取，不会后台持续采集。
          </p>
        </section>
      </div>
    </>
  )
}
