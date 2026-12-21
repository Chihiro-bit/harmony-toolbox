import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode
} from 'react'
import {
  ArrowLeft,
  Camera,
  Home,
  Keyboard,
  Pin,
  SlidersHorizontal,
  Smartphone,
  X,
  Pause,
  Play,
  RefreshCw,
  Send
} from 'lucide-react'
import {
  STREAM_QUALITY_PRESETS,
  type ScreenFrame,
  type StreamQuality,
  type StreamTouchAction
} from '@shared/types'
import { clamp, cn, errText, formatClock } from '../lib'
import { useApp } from '../state'
import { useHdCast } from '../useHdCast'
import { Callout, Spinner, useUi } from '../ui'

const INTERVALS = [
  { value: 700, label: '流畅 · 0.7 秒' },
  { value: 1000, label: '标准 · 1 秒' },
  { value: 1500, label: '均衡 · 1.5 秒' },
  { value: 2000, label: '省流 · 2 秒' }
]

const QUALITY_ORDER: StreamQuality[] = ['smooth', 'balanced', 'sharp']

interface GestureBox {
  sx: number
  sy: number
  cx: number
  cy: number
}

interface GestureRef extends GestureBox {
  pointerId: number
  time: number
  rect: DOMRect
}

interface HdTouchState {
  active: boolean
  pointerId: number
  nx: number
  ny: number
  pending: { nx: number; ny: number } | null
  raf: number | null
  moved: boolean
}

export default function ScreenPage(): ReactNode {
  const app = useApp()
  const { toast } = useUi()
  const selected = app.device?.selected ?? null
  const hasDevice = Boolean(selected && app.device?.info)

  const [panel, setPanel] = useState<'quality' | 'keyboard' | null>(null)
  const [pinned, setPinned] = useState(false)
  const [checking, setChecking] = useState(false)
  const [quality, setQuality] = useState<StreamQuality>('balanced')
  const [snapshotPlaying, setSnapshotPlaying] = useState(true)
  const [intervalMs, setIntervalMs] = useState(1000)
  const [frame, setFrame] = useState<ScreenFrame | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const [sending, setSending] = useState(false)
  const [saving, setSaving] = useState(false)
  const [keyBusy, setKeyBusy] = useState<'Back' | 'Home' | null>(null)
  const [text, setText] = useState('')
  const [sendingText, setSendingText] = useState(false)
  const [gesture, setGesture] = useState<GestureBox | null>(null)
  const [ripple, setRipple] = useState<{ id: number; x: number; y: number } | null>(null)
  const gestureRef = useRef<GestureRef | null>(null)
  const frameRef = useRef<ScreenFrame | null>(null)
  frameRef.current = frame
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const hdTouchRef = useRef<HdTouchState>({
    active: false,
    pointerId: 0,
    nx: 0,
    ny: 0,
    pending: null,
    raf: null,
    moved: false
  })
  const touchErrorAtRef = useRef(0)

  const hd = useHdCast({ enabled: hasDevice, serial: selected, quality, canvasRef })
  const engine: 'starting' | 'hd' | 'snapshot' =
    hd.phase === 'live' ? 'hd' : hd.phase === 'failed' ? 'snapshot' : 'starting'

  useEffect(() => {
    setFrame(null)
    setError(null)
    setSnapshotPlaying(true)
    setPanel(null)
    setText('')
    setGesture(null)
    gestureRef.current = null
  }, [selected])

  // Snapshot capture only runs when the HD attempt failed; when HD is live there is no polling.
  useEffect(() => {
    if (!hasDevice || !selected || hd.phase !== 'failed' || !snapshotPlaying) return
    let cancelled = false
    let timer = 0
    const loop = async (): Promise<void> => {
      if (cancelled) return
      try {
        const next = await window.toolbox.getScreenFrame()
        if (cancelled) return
        setFrame(next)
        setError(null)
      } catch (caught) {
        if (!cancelled) setError(errText(caught))
      }
      if (!cancelled) timer = window.setTimeout(() => void loop(), intervalMs)
    }
    void loop()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [hasDevice, selected, hd.phase, snapshotPlaying, intervalMs, nonce])

  // A mode change abandons any in-flight desktop gesture; the stream service also releases
  // a held touch on its own when a session is torn down.
  useEffect(() => {
    gestureRef.current = null
    setGesture(null)
    const touch = hdTouchRef.current
    if (touch.raf !== null) {
      window.cancelAnimationFrame(touch.raf)
      touch.raf = null
    }
    touch.active = false
    touch.pending = null
    touch.moved = false
  }, [engine])

  useEffect(() => {
    if (engine === 'starting') {
      setFrame(null)
      setError(null)
    }
  }, [engine])

  useEffect(() => {
    if (!panel) return
    const dismiss = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setPanel(null)
    }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
  }, [panel])

  const sendTouch = (action: StreamTouchAction, nx: number, ny: number): void => {
    window.toolbox.streamTouch(action, nx, ny).catch((caught) => {
      const now = performance.now()
      if (now - touchErrorAtRef.current > 2500) {
        touchErrorAtRef.current = now
        toast(errText(caught), 'error')
      }
    })
  }

  const localPoint = (event: ReactPointerEvent<HTMLDivElement>): { x: number; y: number; rect: DOMRect } => {
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: clamp(event.clientX - rect.left, 0, rect.width),
      y: clamp(event.clientY - rect.top, 0, rect.height),
      rect
    }
  }

  const showRipple = (x: number, y: number, rect: DOMRect): void => {
    const id = Date.now()
    setRipple({ id, x: (x / rect.width) * 100, y: (y / rect.height) * 100 })
    window.setTimeout(() => setRipple((previous) => (previous?.id === id ? null : previous)), 680)
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    // Overlay buttons live inside this element; they must not also become touches on the phone.
    if (panel) {
      setPanel(null)
      return
    }
    if (event.target !== event.currentTarget || event.button !== 0) return
    if (engine === 'snapshot' && sending) return
    if (engine === 'starting') return
    const { x, y, rect } = localPoint(event)

    if (engine === 'hd') {
      event.currentTarget.setPointerCapture(event.pointerId)
      gestureRef.current = {
        pointerId: event.pointerId,
        sx: x,
        sy: y,
        cx: x,
        cy: y,
        time: performance.now(),
        rect
      }
      setGesture({ sx: x, sy: y, cx: x, cy: y })
      const touch = hdTouchRef.current
      if (touch.raf !== null) {
        window.cancelAnimationFrame(touch.raf)
        touch.raf = null
      }
      touch.active = true
      touch.pointerId = event.pointerId
      touch.nx = clamp(x / rect.width, 0, 1)
      touch.ny = clamp(y / rect.height, 0, 1)
      touch.pending = null
      touch.moved = false
      sendTouch('down', touch.nx, touch.ny)
      return
    }

    if (!frameRef.current) return
    event.currentTarget.setPointerCapture(event.pointerId)
    gestureRef.current = {
      pointerId: event.pointerId,
      sx: x,
      sy: y,
      cx: x,
      cy: y,
      time: performance.now(),
      rect
    }
    setGesture({ sx: x, sy: y, cx: x, cy: y })
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = gestureRef.current
    if (!current || current.pointerId !== event.pointerId) return
    const { x, y } = localPoint(event)
    current.cx = x
    current.cy = y
    setGesture({ sx: current.sx, sy: current.sy, cx: x, cy: y })

    if (engine !== 'hd') return
    const touch = hdTouchRef.current
    if (!touch.active || touch.pointerId !== event.pointerId) return
    const nx = clamp(x / current.rect.width, 0, 1)
    const ny = clamp(y / current.rect.height, 0, 1)
    if (nx === touch.nx && ny === touch.ny) return
    touch.nx = nx
    touch.ny = ny
    touch.moved = true
    touch.pending = { nx, ny }
    if (touch.raf === null) {
      touch.raf = window.requestAnimationFrame(() => {
        touch.raf = null
        const pending = touch.pending
        touch.pending = null
        if (touch.active && pending) sendTouch('move', pending.nx, pending.ny)
      })
    }
  }

  const clearGesture = (pointerId?: number): void => {
    if (pointerId != null && gestureRef.current && gestureRef.current.pointerId !== pointerId) return
    gestureRef.current = null
    setGesture(null)
  }

  const onPointerCancel = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = gestureRef.current
    if (!current || current.pointerId !== event.pointerId) return
    if (engine === 'hd') {
      const touch = hdTouchRef.current
      if (touch.active && touch.pointerId === event.pointerId) {
        touch.active = false
        if (touch.raf !== null) {
          window.cancelAnimationFrame(touch.raf)
          touch.raf = null
        }
        touch.pending = null
        sendTouch('up', touch.nx, touch.ny)
      }
    }
    clearGesture(event.pointerId)
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = gestureRef.current
    if (!current || current.pointerId !== event.pointerId) return
    const { x, y } = localPoint(event)
    current.cx = x
    current.cy = y
    clearGesture(event.pointerId)
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // 指针捕获可能已自动释放
    }

    const dx = current.cx - current.sx
    const dy = current.cy - current.sy
    const distance = Math.hypot(dx, dy)
    const rect = current.rect
    const endX = clamp(current.cx, 0, rect.width)
    const endY = clamp(current.cy, 0, rect.height)
    showRipple(endX, endY, rect)

    if (engine === 'hd') {
      const touch = hdTouchRef.current
      if (touch.active && touch.pointerId === event.pointerId) {
        touch.active = false
        if (touch.raf !== null) {
          window.cancelAnimationFrame(touch.raf)
          touch.raf = null
        }
        const nx = clamp(endX / rect.width, 0, 1)
        const ny = clamp(endY / rect.height, 0, 1)
        touch.pending = null
        if (touch.moved) {
          touch.nx = nx
          touch.ny = ny
          sendTouch('move', nx, ny)
        }
        sendTouch('up', nx, ny)
      }
      return
    }

    const activeFrame = frameRef.current
    if (engine !== 'snapshot' || !activeFrame) return
    const toPhoneX = (value: number): number => Math.round(clamp(value / rect.width, 0, 1) * activeFrame.width)
    const toPhoneY = (value: number): number => Math.round(clamp(value / rect.height, 0, 1) * activeFrame.height)

    const run = async (): Promise<void> => {
      setSending(true)
      try {
        if (distance < 12) {
          await window.toolbox.screenTap(toPhoneX(endX), toPhoneY(endY))
        } else {
          const duration = Math.max(1, performance.now() - current.time) / 1000
          const velocity = clamp(Math.round(distance / duration), 200, 40000)
          await window.toolbox.screenSwipe(
            toPhoneX(current.sx),
            toPhoneY(current.sy),
            toPhoneX(endX),
            toPhoneY(endY),
            velocity
          )
        }
        setNonce((value) => value + 1)
      } catch (caught) {
        toast(errText(caught), 'error')
      } finally {
        setSending(false)
      }
    }
    void run()
  }

  const pressKey = async (key: 'Back' | 'Home'): Promise<void> => {
    setKeyBusy(key)
    try {
      await window.toolbox.screenKey(key)
      if (hd.phase === 'failed') setNonce((value) => value + 1)
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setKeyBusy(null)
    }
  }

  const submitText = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (!text.trim() || sendingText) return
    setSendingText(true)
    try {
      await window.toolbox.screenText(text)
      setText('')
      toast('已发送文字', 'ok')
      if (hd.phase === 'failed') setNonce((value) => value + 1)
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setSendingText(false)
    }
  }

  const saveScreenshot = async (): Promise<void> => {
    setSaving(true)
    try {
      const result = await window.toolbox.saveScreenshot()
      if (result.saved) toast(`截图已保存：${result.path}`, 'ok')
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setSaving(false)
    }
  }

  const resumeSnapshot = (): void => {
    setSnapshotPlaying(true)
    setNonce((value) => value + 1)
  }

  const toggleSnapshot = (): void => {
    if (snapshotPlaying) {
      setSnapshotPlaying(false)
    } else {
      resumeSnapshot()
    }
  }

  const retryHd = (): void => {
    setSnapshotPlaying(true)
    setFrame(null)
    setError(null)
    hd.retry()
  }

  const changeQuality = (next: StreamQuality): void => {
    if (next === quality) return
    setQuality(next)
    setSnapshotPlaying(true)
  }

  const size = engine === 'hd' ? hd.videoSize : frame
  const aspect = size ? size.width / size.height : 9 / 20
  const device = app.device
  const name = device?.info?.marketName || device?.info?.model || '屏幕控制'
  const status = !hasDevice ? '待连接' : engine === 'hd'
    ? STREAM_QUALITY_PRESETS[quality].label
    : engine === 'starting' ? '连接中' : snapshotPlaying ? '兼容抓帧' : '已暂停'

  const togglePin = async (): Promise<void> => {
    try {
      setPinned(await window.toolbox.pinCastWindow(!pinned))
    } catch (caught) {
      toast(errText(caught), 'error')
    }
  }

  const reconnect = async (): Promise<void> => {
    setChecking(true)
    try {
      const result = await app.refreshDevice()
      if (!result.selected) toast(result.hdcError || '未检测到手机，请检查 USB 连接。', 'info')
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setChecking(false)
    }
  }

  return (
    <main className="cast-window">
      <header className="cast-title drag">
        <Smartphone size={16} />
        <strong>{name}</strong>
        <span className={cn('cast-status', hasDevice && engine)}>{status}</span>
      </header>

      <section className="cast-stage">
        {!hasDevice ? (
          <div className="cast-empty">
            <Smartphone size={38} strokeWidth={1.4} />
            <h2>{!device ? '正在检测设备' : device.selected ? '设备信息读取失败' : '等待手机连接'}</h2>
            <p>{device?.infoError || device?.hdcError || '请用 USB 数据线连接手机，并在手机上允许 USB 调试。连接成功后将自动投屏。'}</p>
            <button className="btn btn-secondary" disabled={checking || !device} onClick={() => void reconnect()}>
              {checking ? <Spinner /> : <RefreshCw size={15} />} 重新检测
            </button>
          </div>
        ) : (
          <div className="cast-display" style={{ '--aspect': aspect } as CSSProperties}>
            <div
              className="screen-viewport"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onContextMenu={(event) => event.preventDefault()}
            >
              {engine !== 'snapshot' && (
                <canvas ref={canvasRef} className="screen-canvas" aria-label="手机实时画面" />
              )}
              {engine === 'snapshot' && frame && (
                <img
                  className="screen-image"
                  src={frame.dataUrl}
                  alt="手机当前画面"
                  draggable={false}
                  onDragStart={(event) => event.preventDefault()}
                />
              )}
              {gesture && (
                <svg className="gesture-layer" aria-hidden="true">
                  <line x1={gesture.sx} y1={gesture.sy} x2={gesture.cx} y2={gesture.cy} />
                  <circle cx={gesture.sx} cy={gesture.sy} r={4} />
                  <circle cx={gesture.cx} cy={gesture.cy} r={6} />
                </svg>
              )}
              {ripple && (
                <span
                  key={ripple.id}
                  className="tap-ripple"
                  style={{ left: `${ripple.x}%`, top: `${ripple.y}%` }}
                />
              )}
              {engine === 'snapshot' && sending && <div className="screen-busy">正在发送操作…</div>}
              {engine === 'starting' && (
                <div className="screen-overlay">
                  <Spinner size={22} />
                  <span className="overlay-title">正在连接高清投屏</span>
                  <span className="overlay-message">首次启动约需 2–5 秒，将自动启用 H.264 硬件编码</span>
                </div>
              )}
              {engine === 'snapshot' && !frame && !error && (
                <div className="screen-overlay">
                  <Spinner size={22} />
                  <span>正在获取手机画面…</span>
                </div>
              )}
              {engine === 'snapshot' && !frame && error && (
                <div className="screen-overlay screen-overlay-error">
                  <span className="overlay-title">无法获取画面</span>
                  <span className="overlay-message">{error}</span>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setError(null)
                      resumeSnapshot()
                    }}
                  >
                    <RefreshCw size={15} /> 重试
                  </button>
                </div>
              )}
              {engine === 'snapshot' && frame && !snapshotPlaying && (
                <div className="screen-overlay">
                  <span className="overlay-title">画面已暂停</span>
                  <span className="overlay-message">继续画面后可以点击和滑动</span>
                  <button type="button" className="btn btn-primary" onClick={resumeSnapshot}>
                    <Play size={15} /> 继续画面
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
        {hasDevice && error && frame && <div className="screen-busy" title={error}>画面刷新失败</div>}
      </section>

      {hasDevice && panel && (
        <section className="cast-panel">
          <div className="section-heading">
            <h2>{panel === 'keyboard' ? '发送文字到手机' : '画面设置'}</h2>
            <button type="button" className="icon-btn small" aria-label="收起面板" onClick={() => setPanel(null)}>
              <X size={16} />
            </button>
          </div>
          {panel === 'keyboard' ? (
            <form className="text-send" onSubmit={(event) => void submitText(event)}>
              <input autoFocus aria-label="输入文字"
                className="text-input"
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder="先点击手机上的输入框"
                maxLength={300}
                spellCheck={false}
              />
              <button type="submit" className="btn btn-primary" disabled={!text.trim() || sendingText}>
                {sendingText ? <Spinner /> : <Send size={15} />}发送
              </button>
            </form>
          ) : (
            <>
              {engine === 'starting' && (
                <div className="hd-starting-row">
                  <Spinner size={16} />
                  <span>正在启动 H.264 硬件编码投屏…</span>
                </div>
              )}

              {engine === 'hd' && (
                <>
                  <div className="control-row">
                    <select
                      className="select"
                      value={quality}
                      onChange={(event) => changeQuality(event.target.value as StreamQuality)}
                      aria-label="投屏画质"
                    >
                      {QUALITY_ORDER.map((key) => {
                        const preset = STREAM_QUALITY_PRESETS[key]
                        return (
                          <option key={key} value={key}>
                            {preset.label} · {preset.hint}
                          </option>
                        )
                      })}
                    </select>
                  </div>
                  <div className="hd-meta">
                    <span>{hd.info?.transport === 'grpc' ? 'gRPC' : 'WebSocket'} 通道</span>
                    <span>
                      {hd.info?.displayWidth ?? '--'} × {hd.info?.displayHeight ?? '--'} 设备分辨率
                    </span>
                  </div>
                </>
              )}

              {engine === 'snapshot' && (
                <>
                  <div className="control-row">
                    <button
                      type="button"
                      className={cn('btn', snapshotPlaying ? 'btn-secondary' : 'btn-primary')}
                      onClick={toggleSnapshot}
                      disabled={sending}
                    >
                      {snapshotPlaying ? <Pause size={15} /> : <Play size={15} />}
                      {snapshotPlaying ? '暂停' : '继续'}
                    </button>
                    <select
                      className="select"
                      value={intervalMs}
                      onChange={(event) => setIntervalMs(Number(event.target.value))}
                      disabled={!snapshotPlaying}
                      aria-label="抓帧间隔"
                    >
                      {INTERVALS.map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      title="立即刷新"
                      aria-label="立即刷新"
                      onClick={() => {
                        setError(null)
                        setNonce((value) => value + 1)
                      }}
                      disabled={!snapshotPlaying}
                    >
                      <RefreshCw size={16} />
                    </button>
                  </div>
                  <Callout tone="warn" className="hd-fallback-callout">
                    <span className="hd-fallback-text">
                      高清投屏不可用，已切换为兼容抓帧（约 1–2 帧/秒）。
                      {hd.failureReason ? `原因：${hd.failureReason}` : ''}
                    </span>
                    <button type="button" className="btn btn-secondary btn-sm hd-retry-btn" onClick={retryHd}>
                      <RefreshCw size={13} /> 重试高清
                    </button>
                  </Callout>
                </>
              )}
              {size && (
                <p className="cast-meta">
                  {size.width} × {size.height} · {engine === 'hd'
                    ? `H.264 · 目标 ${STREAM_QUALITY_PRESETS[quality].frameRate} fps`
                    : frame && `${formatClock(frame.capturedAt)} 更新`}
                </p>
              )}
            </>
          )}
        </section>
      )}

      <nav className="cast-toolbar" aria-label="投屏工具">
        <button className="icon-btn" title="返回" aria-label="返回" disabled={!hasDevice || !!keyBusy} onClick={() => void pressKey('Back')}>
          {keyBusy === 'Back' ? <Spinner /> : <ArrowLeft size={19} />}
        </button>
        <button className="icon-btn" title="桌面" aria-label="桌面" disabled={!hasDevice || !!keyBusy} onClick={() => void pressKey('Home')}>
          {keyBusy === 'Home' ? <Spinner /> : <Home size={18} />}
        </button>
        <span className="cast-separator" />
        <button className="icon-btn" title="输入文字" aria-label="输入文字" aria-expanded={panel === 'keyboard'} disabled={!hasDevice}
          onClick={() => setPanel(panel === 'keyboard' ? null : 'keyboard')}>
          <Keyboard size={19} />
        </button>
        <button className="icon-btn" title="保存截图" aria-label="保存截图" disabled={!hasDevice || saving} onClick={() => void saveScreenshot()}>
          {saving ? <Spinner /> : <Camera size={18} />}
        </button>
        <button className="icon-btn" title="画面设置" aria-label="画面设置" aria-expanded={panel === 'quality'} disabled={!hasDevice}
          onClick={() => setPanel(panel === 'quality' ? null : 'quality')}>
          <SlidersHorizontal size={18} />
        </button>
        <span className="cast-separator" />
        <button className="icon-btn" title={pinned ? '取消置顶' : '窗口置顶'} aria-label="窗口置顶" aria-pressed={pinned} onClick={() => void togglePin()}>
          <Pin size={18} fill={pinned ? 'currentColor' : 'none'} />
        </button>
      </nav>
    </main>
  )
}
