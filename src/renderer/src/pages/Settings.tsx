import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import {
  CheckCircle2,
  Cable,
  FolderOpen,
  Info,
  Laptop,
  Moon,
  Palette,
  RefreshCw,
  Sun
} from 'lucide-react'
import type { AppInfo, ThemeMode } from '@shared/types'
import { cn, errText } from '../lib'
import { useApp } from '../state'
import { Badge, Callout, InfoField, PageHeader, Spinner, useUi } from '../ui'

type BusyKind = 'refresh' | 'choose' | 'reset' | 'theme' | 'logDir' | 'dataDir' | null

interface ThemeOption {
  value: ThemeMode
  label: string
  desc: string
  icon: ComponentType<{ size?: number }>
}

const THEMES: ThemeOption[] = [
  { value: 'system', label: '跟随系统', desc: '随 Windows 深浅色自动切换', icon: Laptop },
  { value: 'light', label: '浅色', desc: '明亮清爽的浅色界面', icon: Sun },
  { value: 'dark', label: '深色', desc: '适合夜间使用的深色界面', icon: Moon }
]

export default function SettingsPage(): ReactNode {
  const app = useApp()
  const { toast } = useUi()
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [busy, setBusy] = useState<BusyKind>(null)
  const device = app.device

  useEffect(() => {
    let alive = true
    window.toolbox
      .getAppInfo()
      .then((value) => {
        if (alive) setInfo(value)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const connectedCount = device?.devices.filter((item) => item.connected).length ?? 0
  const hdcPath = device?.hdcPath ?? null
  const connected = Boolean(device?.selected)
  const healthy = Boolean(device?.hdcAvailable && !device?.hdcError)
  const displayName = device?.info?.marketName || device?.info?.model || device?.selected || ''
  const usingCustomHdc = Boolean(app.settings.hdcPath)

  const refresh = async (): Promise<void> => {
    if (busy) return
    setBusy('refresh')
    try {
      const state = await app.refreshDevice()
      if (state.selected) toast(`设备连接正常：${state.info?.marketName || state.selected}`, 'ok')
      else if (state.hdcError) toast(state.hdcError, 'error')
      else toast('未检测到鸿蒙设备。', 'info')
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setBusy(null)
    }
  }

  const chooseHdc = async (): Promise<void> => {
    if (busy) return
    setBusy('choose')
    try {
      const result = await window.toolbox.chooseHdc()
      if (result.canceled) return
      await app.refreshSettings()
      if (result.state.hdcError) {
        toast(`已选择 HDC 工具，但连接检测失败：${result.state.hdcError}`, 'error')
      } else if (result.state.selected) {
        toast(`已使用新的 HDC 工具连接到 ${result.state.info?.marketName || result.state.selected}`, 'ok')
      } else {
        toast('已选择 HDC 工具，暂未检测到手机。', 'info')
      }
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setBusy(null)
    }
  }

  const resetHdc = async (): Promise<void> => {
    if (busy) return
    setBusy('reset')
    try {
      const state = await window.toolbox.resetHdc()
      await app.refreshSettings()
      if (state.hdcError) toast(state.hdcError, 'error')
      else toast('已恢复自动检测 HDC 工具。', 'ok')
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setBusy(null)
    }
  }

  const changeTheme = async (theme: ThemeMode): Promise<void> => {
    if (busy || theme === app.settings.theme) return
    setBusy('theme')
    try {
      await app.saveSettings({ ...app.settings, theme })
      toast('外观已切换并保存。', 'ok')
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setBusy(null)
    }
  }

  const openDir = async (kind: 'logDir' | 'dataDir'): Promise<void> => {
    if (busy) return
    setBusy(kind)
    try {
      if (kind === 'logDir') await window.toolbox.openLogDir()
      else await window.toolbox.openDataDir()
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <PageHeader title="设置" desc="连接方式、外观与关于" />

      <div className="settings-stack">
        <section className="card settings-card">
          <div className="settings-card-head">
            <span className="settings-icon">
              <Cable size={19} />
            </span>
            <div>
              <h2>手机连接</h2>
              <p>工具箱通过 HDC 与鸿蒙手机通信，默认优先使用内置的 hdc.exe。</p>
            </div>
            <div className="settings-status">
              {!device ? (
                <Badge tone="muted" dot>正在检测</Badge>
              ) : connected ? (
                <Badge tone={healthy ? 'ok' : 'warn'} dot>{healthy ? '已连接' : '连接异常'}</Badge>
              ) : device.hdcAvailable ? (
                <Badge tone="muted" dot>未检测到设备</Badge>
              ) : (
                <Badge tone="danger" dot>未找到 HDC</Badge>
              )}
            </div>
          </div>

          <div className="settings-connection">
            <div className="connection-summary">
              <div className="connection-name">
                {connected ? displayName : device ? '等待手机连接' : '正在检测手机连接…'}
              </div>
              <div className="connection-sub">
                {connected
                  ? `${device?.info?.brand || '鸿蒙设备'} · ${device?.selected}`
                  : device?.hdcAvailable
                    ? '请用 USB 数据线连接手机，并在手机上允许 USB 调试。'
                    : '没有找到可用的 HDC 工具。'}
              </div>
            </div>
            <div className="connection-meta">
              <InfoField
                label="HDC 来源"
                value={usingCustomHdc ? '自定义 hdc.exe' : hdcPath ? '自动检测 / 内置优先' : '--'}
              />
              <InfoField
                label="已识别设备"
                value={device ? `${device.devices.length} 台${connectedCount ? `，${connectedCount} 台在线` : ''}` : '--'}
              />
            </div>
            <div className="connection-path">
              <InfoField label="HDC 工具" value={hdcPath || '未找到'} mono />
            </div>
          </div>

          {device?.infoError && <Callout tone="warn">{device.infoError}</Callout>}
          {device?.hdcError && <Callout tone="danger">{device.hdcError}</Callout>}

          <div className="settings-actions">
            <button type="button" className="btn btn-primary" onClick={() => void refresh()} disabled={busy !== null}>
              {busy === 'refresh' ? <Spinner /> : <RefreshCw size={15} />}
              重新检测连接
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => void chooseHdc()} disabled={busy !== null}>
              {busy === 'choose' ? <Spinner /> : <FolderOpen size={15} />}
              选择 hdc.exe
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void resetHdc()}
              disabled={busy !== null || !usingCustomHdc}
            >
              {busy === 'reset' ? <Spinner /> : null}
              恢复自动检测
            </button>
          </div>
          <p className="settings-hint">
            如果自动检测找不到 HDC，可以选择 DevEco Studio 或 OpenHarmony SDK 的 <code>toolchains</code> 目录里的
            <code>hdc.exe</code>。更换 HDC 工具后会立即重新检测连接。
          </p>
        </section>

        <section className="card settings-card">
          <div className="settings-card-head">
            <span className="settings-icon">
              <Palette size={19} />
            </span>
            <div>
              <h2>外观</h2>
              <p>选择界面主题，立即生效并记住你的选择。</p>
            </div>
          </div>
          <div className="theme-grid" role="radiogroup" aria-label="界面主题">
            {THEMES.map((theme) => {
              const Icon = theme.icon
              const active = app.settings.theme === theme.value
              return (
                <button
                  key={theme.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={cn('theme-option', active && 'active')}
                  onClick={() => void changeTheme(theme.value)}
                  disabled={busy === 'theme'}
                >
                  <span className="theme-option-icon">
                    <Icon size={20} />
                  </span>
                  <span className="theme-option-text">
                    <strong>{theme.label}</strong>
                    <span>{theme.desc}</span>
                  </span>
                  {active && <CheckCircle2 size={18} className="theme-check" />}
                  {busy === 'theme' && active && <Spinner />}
                </button>
              )
            })}
          </div>
        </section>

        <section className="card settings-card">
          <div className="settings-card-head">
            <span className="settings-icon">
              <Info size={19} />
            </span>
            <div>
              <h2>关于</h2>
              <p>版本信息、运行环境与数据目录。</p>
            </div>
          </div>
          <div className="about-grid">
            <InfoField label="应用名称" value={info?.name || '鸿蒙工具箱'} />
            <InfoField label="当前版本" value={info ? `v${info.version}` : '--'} />
            <InfoField label="Electron" value={info?.electron || '--'} />
            <InfoField label="Chromium" value={info?.chrome || '--'} />
            <InfoField label="Node.js" value={info?.node || '--'} />
            <InfoField label="界面语言" value="简体中文" />
          </div>
          <p className="settings-hint">
            屏幕控制基于 HDC 的 snapshot_display 抓帧与 uitest 注入；电量、温度、CPU、内存和网络数据来自 BatteryService、/proc 与 df。
            内置 HDC 工具来自 OpenHarmony SDK，遵循其原始许可，许可文件随资源一并分发。
          </p>
          <div className="settings-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void openDir('dataDir')}
              disabled={busy !== null}
            >
              {busy === 'dataDir' ? <Spinner /> : <FolderOpen size={15} />}
              打开数据目录
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void openDir('logDir')}
              disabled={busy !== null}
            >
              {busy === 'logDir' ? <Spinner /> : <FolderOpen size={15} />}
              打开日志目录
            </button>
          </div>
        </section>
      </div>
    </>
  )
}
