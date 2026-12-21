import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  RefreshCw,
  Smartphone,
  X,
  XCircle
} from 'lucide-react'
import { cn, errText } from './lib'
import { useApp } from './state'
import type { Destination } from '@shared/types'

export function useNavigate(): (to: Destination) => void {
  const { go } = useApp()
  const { toast } = useUi()
  return (to) => {
    if (to === 'screen') {
      void window.toolbox.openCastWindow().catch((error) => toast(errText(error), 'error'))
    } else {
      go(to)
    }
  }
}

export type Tone = 'ok' | 'error' | 'info' | 'warn'

export interface ConfirmOptions {
  title: string
  message?: ReactNode
  detail?: ReactNode
  confirmText?: string
  cancelText?: string
  tone?: 'primary' | 'danger'
}

interface UiApi {
  confirm: (options: ConfirmOptions) => Promise<boolean>
  toast: (text: string, tone?: Tone) => void
}

const UiContext = createContext<UiApi | null>(null)

export function useUi(): UiApi {
  const value = useContext(UiContext)
  if (!value) throw new Error('useUi 必须在 UiProvider 内使用')
  return value
}

type ToastItem = { id: number; tone: Tone; text: string }

export function UiProvider({ children }: { children: ReactNode }): ReactNode {
  const [dialog, setDialog] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const idRef = useRef(1)

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setDialog({ ...options, resolve })
    })
  }, [])

  const toast = useCallback((text: string, tone: Tone = 'info') => {
    const id = idRef.current++
    setToasts((previous) => [...previous.slice(-2), { id, tone, text }])
    window.setTimeout(() => {
      setToasts((previous) => previous.filter((item) => item.id !== id))
    }, tone === 'error' ? 5000 : 3400)
  }, [])

  const finish = (ok: boolean): void => {
    if (!dialog) return
    const { resolve } = dialog
    setDialog(null)
    resolve(ok)
  }

  return (
    <UiContext.Provider value={{ confirm, toast }}>
      {children}
      {dialog &&
        createPortal(
          <ConfirmDialog
            spec={dialog}
            onCancel={() => finish(false)}
            onConfirm={() => finish(true)}
          />,
          document.body
        )}
      <div className="toasts" aria-live="polite">
        {toasts.map((item) => {
          const Icon = item.tone === 'ok' ? CheckCircle2 : item.tone === 'error' ? XCircle : item.tone === 'warn' ? AlertTriangle : Info
          return (
            <div key={item.id} className={cn('toast', `toast-${item.tone}`)}>
              <Icon size={17} />
              <span>{item.text}</span>
            </div>
          )
        })}
      </div>
    </UiContext.Provider>
  )
}

function ConfirmDialog({
  spec,
  onCancel,
  onConfirm
}: {
  spec: ConfirmOptions
  onCancel: () => void
  onConfirm: () => void
}): ReactNode {
  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onCancel])

  const danger = spec.tone === 'danger'
  const Icon = danger ? AlertTriangle : Info
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
    >
      <div className="modal-panel confirm-panel" role="dialog" aria-modal="true" aria-label={spec.title}>
        <div className={cn('confirm-icon', danger && 'danger')}>
          <Icon size={22} />
        </div>
        <h2 className="confirm-title">{spec.title}</h2>
        {spec.message && <div className="confirm-message">{spec.message}</div>}
        {spec.detail && <div className="confirm-detail">{spec.detail}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel} autoFocus>
            {spec.cancelText ?? '取消'}
          </button>
          <button type="button" className={cn('btn', danger ? 'btn-danger' : 'btn-primary')} onClick={onConfirm}>
            {spec.confirmText ?? '确定'}
          </button>
        </div>
      </div>
    </div>
  )
}

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  width = 580
}: {
  title: ReactNode
  subtitle?: ReactNode
  onClose: () => void
  children: ReactNode
  width?: number
}): ReactNode {
  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="modal-panel" role="dialog" aria-modal="true" style={{ width }}>
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p className="modal-subtitle">{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body
  )
}

export function PageHeader({
  title,
  desc,
  actions
}: {
  title: string
  desc?: ReactNode
  actions?: ReactNode
}): ReactNode {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {desc && <p>{desc}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  )
}

export function Badge({
  tone = 'muted',
  children,
  dot = false,
  className
}: {
  tone?: 'ok' | 'warn' | 'danger' | 'info' | 'muted' | 'accent'
  children: ReactNode
  dot?: boolean
  className?: string
}): ReactNode {
  return (
    <span className={cn('badge', `badge-${tone}`, className)}>
      {dot && <i className="badge-dot" />}
      {children}
    </span>
  )
}

export function Callout({
  tone = 'info',
  children,
  className
}: {
  tone?: 'info' | 'warn' | 'danger' | 'ok'
  children: ReactNode
  className?: string
}): ReactNode {
  const Icon = tone === 'warn' || tone === 'danger' ? AlertTriangle : tone === 'ok' ? CheckCircle2 : Info
  return (
    <div className={cn('callout', `callout-${tone}`, className)}>
      <Icon size={16} className="callout-icon" />
      <div className="callout-body">{children}</div>
    </div>
  )
}

export function Spinner({ size = 16 }: { size?: number }): ReactNode {
  return <Loader2 size={size} className="spin" />
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  disabled = false,
  className
}: {
  value: T
  options: Array<{ value: T; label: ReactNode; count?: number; disabled?: boolean }>
  onChange: (value: T) => void
  disabled?: boolean
  className?: string
}): ReactNode {
  return (
    <div className={cn('segmented', className)} role="tablist">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={option.value === value}
          disabled={disabled || option.disabled}
          className={cn('seg', option.value === value && 'active')}
          onClick={() => onChange(option.value)}
        >
          {option.label}
          {typeof option.count === 'number' && <span className="seg-count">{option.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Switch({
  checked,
  onChange,
  label,
  disabled = false
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label?: string
  disabled?: boolean
}): ReactNode {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={cn('switch', checked && 'on')}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-knob" />
    </button>
  )
}

export function InfoField({
  label,
  value,
  mono = false
}: {
  label: string
  value: ReactNode
  mono?: boolean
}): ReactNode {
  const empty = value == null || value === ''
  return (
    <div className="info-field">
      <span className="info-label">{label}</span>
      <span className={cn('info-value', mono && 'mono')}>{empty ? '--' : value}</span>
    </div>
  )
}

const PALETTES: Array<[string, string]> = [
  ['#ef4444', '#f97316'],
  ['#f97316', '#f59e0b'],
  ['#14b8a6', '#0ea5e9'],
  ['#3b82f6', '#6366f1'],
  ['#8b5cf6', '#d946ef'],
  ['#ec4899', '#f43f5e'],
  ['#10b981', '#0d9488'],
  ['#0ea5e9', '#2563eb'],
  ['#64748b', '#475569'],
  ['#f59e0b', '#ea580c']
]

export function AppIcon({ label, size = 40 }: { label: string; size?: number }): ReactNode {
  const text = (label || '?').trim()
  let hash = 0
  for (const char of text) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  const palette = PALETTES[hash % PALETTES.length]
  const initial = text.slice(0, 1).toUpperCase()
  const style: CSSProperties = {
    width: size,
    height: size,
    borderRadius: Math.max(9, Math.round(size * 0.27)),
    fontSize: Math.round(size * 0.44),
    background: `linear-gradient(140deg, ${palette[0]}, ${palette[1]})`
  }
  return (
    <span className="app-icon" style={style} aria-hidden="true">
      {initial}
    </span>
  )
}

export function EmptyState({
  icon,
  title,
  desc,
  action
}: {
  icon: ReactNode
  title: string
  desc?: ReactNode
  action?: ReactNode
}): ReactNode {
  return (
    <div className="card empty-state">
      <div className="empty-state-icon">{icon}</div>
      <h2>{title}</h2>
      {desc && <p>{desc}</p>}
      {action && <div className="empty-state-action">{action}</div>}
    </div>
  )
}

export function DeviceMissing(): ReactNode {
  const app = useApp()
  const { toast } = useUi()
  const [busy, setBusy] = useState(false)

  const retry = async (): Promise<void> => {
    setBusy(true)
    try {
      const state = await app.refreshDevice()
      if (!state.selected) {
        toast(state.hdcError ? '连接检测失败，请查看下方提示。' : '仍未检测到鸿蒙手机。', state.hdcError ? 'error' : 'info')
      }
    } catch (error) {
      toast(errText(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  if (!app.device) {
    return (
      <div className="card empty-device loading-device">
        <Spinner size={24} />
        <p>正在检测设备连接…</p>
      </div>
    )
  }

  const hasSelected = Boolean(app.device.selected)
  return (
    <div className="card empty-device">
      <div className="empty-art">
        <Smartphone size={44} strokeWidth={1.7} />
      </div>
      <h2>{hasSelected ? '已发现设备，但读取设备信息失败' : '还没有连接鸿蒙手机'}</h2>
      <p className="empty-lead">
        {hasSelected
          ? 'HDC 已识别到一台设备，但没有读到完整的设备信息。请保持手机解锁，然后重新检测连接。'
          : '用 USB 数据线把手机连接到电脑，并在手机上允许 USB 调试。识别成功后，这里会自动显示设备信息。'}
      </p>
      {!hasSelected && (
        <ol className="setup-steps">
          <li>
            <span>1</span>
            <div>
              <strong>打开开发人员选项</strong>
              <p>在手机「设置 → 关于手机」中连续点击版本号，开启开发者模式。</p>
            </div>
          </li>
          <li>
            <span>2</span>
            <div>
              <strong>开启 USB 调试</strong>
              <p>在「设置 → 系统和更新 → 开发人员选项」中打开 USB 调试，并用数据线连接电脑。</p>
            </div>
          </li>
          <li>
            <span>3</span>
            <div>
              <strong>在手机上允许调试</strong>
              <p>出现授权提示时选择允许；工具箱保持打开会自动重新检测。</p>
            </div>
          </li>
        </ol>
      )}
      {app.device.infoError && <Callout tone="warn">{app.device.infoError}</Callout>}
      {app.device.hdcError && <Callout tone="danger">{app.device.hdcError}</Callout>}
      <div className="empty-actions">
        <button type="button" className="btn btn-primary" onClick={() => void retry()} disabled={busy}>
          {busy ? <Spinner /> : <RefreshCw size={15} />}
          重新检测
        </button>
      </div>
      <div className="empty-foot">
        当前 HDC：<code>{app.device.hdcPath || '未找到'}</code>
      </div>
    </div>
  )
}
