import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type MouseEvent as ReactMouseEvent,
  type ReactNode
} from 'react'
import {
  Activity,
  Boxes,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Home,
  MonitorSmartphone,
  ScrollText,
  Settings,
  Smartphone,
  Terminal,
  Trash2,
  Wrench
} from 'lucide-react'
import type { Destination, LogLevel } from '@shared/types'
import { cn, errText, formatClock } from './lib'
import { useApp } from './state'
import { Spinner, useNavigate, useUi } from './ui'
import OverviewPage from './pages/Overview'
import AppsPage from './pages/Apps'
import MonitorPage from './pages/Monitor'
import ToolsPage from './pages/Tools'
import SystemLogsPage from './pages/SystemLogs'
import SettingsPage from './pages/Settings'

type IconComponent = ComponentType<{ size?: number; strokeWidth?: number }>

const NAV: Array<{ id: Destination; label: string; icon: IconComponent }> = [
  { id: 'overview', label: '概览', icon: Home },
  { id: 'screen', label: '屏幕控制', icon: MonitorSmartphone },
  { id: 'apps', label: '应用管理', icon: Boxes },
  { id: 'monitor', label: '电量与性能', icon: Activity },
  { id: 'tools', label: '系统工具', icon: Wrench },
  { id: 'hilog', label: '系统日志', icon: ScrollText },
  { id: 'settings', label: '设置', icon: Settings }
]

const LOG_LEVEL_TEXT: Record<LogLevel, string> = {
  info: '信息',
  ok: '成功',
  warn: '警告',
  error: '错误'
}

function BrandGlyph(): ReactNode {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="6" y="2.5" width="12" height="19" rx="3.2" />
      <path d="M9.2 12h1.3l1.1-3 1.8 6 1.1-3h1.4" />
    </svg>
  )
}

function LogPanel(): ReactNode {
  const app = useApp()
  const { toast } = useUi()
  const [open, setOpen] = useState(false)
  const listRef = useRef<HTMLDivElement | null>(null)
  const logs = app.logs
  const last = logs[logs.length - 1]

  useEffect(() => {
    if (!open) return
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [open, logs.length])

  const clear = async (event: ReactMouseEvent): Promise<void> => {
    event.stopPropagation()
    try {
      await app.clearLogs()
      toast('已清空本次会话的操作日志显示，磁盘中的日志文件保持不变。', 'info')
    } catch (caught) {
      toast(errText(caught), 'error')
    }
  }

  return (
    <section className={cn('log-panel', open && 'open')} aria-label="操作日志">
      <div className="log-bar">
        <button
          type="button"
          className="log-toggle"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
        >
          <Terminal size={14} />
          <span className="log-title">操作日志</span>
          {logs.length > 0 && <span className="log-count">{logs.length}</span>}
          {last ? (
            <span className="log-latest">
              <span className={`log-latest-dot level-${last.level}`} />
              {last.text}
            </span>
          ) : (
            <span className="log-latest log-latest-empty">暂无操作记录</span>
          )}
        </button>
        <div className="log-bar-actions">
          <button
            type="button"
            className="icon-btn small"
            onClick={(event) => void clear(event)}
            title="清空当前显示"
            aria-label="清空当前显示"
            disabled={logs.length === 0}
          >
            <Trash2 size={14} />
          </button>
          <button
            type="button"
            className="icon-btn small"
            onClick={() => setOpen((value) => !value)}
            title={open ? '收起日志' : '展开日志'}
            aria-label={open ? '收起日志' : '展开日志'}
          >
            {open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
          </button>
        </div>
      </div>
      {open && (
        <div className="log-list" ref={listRef} role="log" aria-label="操作日志内容">
          {logs.length === 0 ? (
            <div className="log-empty">暂无操作记录。工具箱会在这里显示连接设备、安装应用、清理数据等操作结果。</div>
          ) : (
            logs.map((entry) => (
              <div className="log-entry" key={entry.id}>
                <span className="log-time">{formatClock(entry.time)}</span>
                <span className={`log-level-text level-${entry.level}`}>{LOG_LEVEL_TEXT[entry.level]}</span>
                <span className="log-text">{entry.text}</span>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  )
}

function Sidebar(): ReactNode {
  const app = useApp()
  const navigate = useNavigate()
  const { toast } = useUi()
  const [switching, setSwitching] = useState(false)
  const device = app.device
  const devices = device?.devices ?? []
  const selected = device?.selected ?? null
  const info = device?.info ?? null
  const displayName = selected ? info?.marketName || info?.model || selected : '未连接设备'

  const switchDevice = async (serial: string): Promise<void> => {
    if (!serial || serial === selected || switching) return
    setSwitching(true)
    try {
      const state = await app.selectDevice(serial)
      if (state.selected) toast(`已切换到 ${state.info?.marketName || state.selected}`, 'ok')
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setSwitching(false)
    }
  }

  return (
    <aside className="sidebar">
      <div className="brand drag">
        <div className="brand-mark">
          <BrandGlyph />
        </div>
        <div className="brand-text">
          <span className="brand-name">鸿蒙工具箱</span>
          <span className="brand-sub">Harmony Toolbox</span>
        </div>
      </div>

      <nav className="nav-scroll" aria-label="主导航">
        {NAV.map((item) => {
          const Icon = item.icon
          const active = app.page === item.id
          return (
            <button
              key={item.id}
              type="button"
              className={cn('nav-item', active && 'active')}
              onClick={() => navigate(item.id)}
              title={item.id === 'screen' ? '在独立窗口中投屏' : undefined}
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={17} strokeWidth={1.9} />
              {item.label}
              {item.id === 'screen' && <ExternalLink size={13} style={{ marginLeft: 'auto' }} />}
            </button>
          )
        })}
      </nav>

      <div className="sidebar-bottom">
        {devices.length > 1 && (
          <div className="device-picker">
            <label htmlFor="device-picker">连接了 {devices.length} 台设备，操作哪一台？</label>
            <select
              id="device-picker"
              value={selected ?? ''}
              onChange={(event) => void switchDevice(event.target.value)}
              disabled={switching}
            >
              {!selected && <option value="">请选择…</option>}
              {devices.map((target) => (
                <option key={target.serial} value={target.serial} disabled={!target.connected}>
                  {target.serial} · {target.connected ? target.transport.toUpperCase() || 'USB' : '离线'}
                </option>
              ))}
            </select>
          </div>
        )}
        <button type="button" className="sidebar-device" onClick={() => app.go('overview')} title="查看设备概览">
          <span className="sd-icon">
            {switching ? <Spinner size={17} /> : <Smartphone size={18} />}
          </span>
          <span className="sd-text">
            <span className="sd-name">{displayName}</span>
            <span className="sd-mode">
              {selected ? (device?.infoError ? '已连接 · 信息读取失败' : '已连接 · HDC') : device?.hdcError ? 'HDC 检测失败' : '请连接鸿蒙手机'}
            </span>
          </span>
          <span className={cn('sd-dot', selected && 'online')} aria-hidden="true" />
        </button>
      </div>
    </aside>
  )
}

export default function App(): ReactNode {
  const app = useApp()
  const contentRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 })
  }, [app.page])

  let page: ReactNode
  switch (app.page) {
    case 'apps':
      page = <AppsPage />
      break
    case 'monitor':
      page = <MonitorPage />
      break
    case 'tools':
      page = <ToolsPage />
      break
    case 'hilog':
      page = <SystemLogsPage />
      break
    case 'settings':
      page = <SettingsPage />
      break
    default:
      page = <OverviewPage />
  }

  return (
    <div className="app">
      <Sidebar />
      <main className="main">
        <div className="titlebar drag" />
        <div className="content" ref={contentRef}>
          <div className="page" key={app.page}>
            {page}
          </div>
        </div>
        <LogPanel />
      </main>
    </div>
  )
}
