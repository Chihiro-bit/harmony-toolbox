import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  Eraser,
  MoreHorizontal,
  Package,
  Play,
  RefreshCw,
  Search,
  StopCircle,
  Trash2
} from 'lucide-react'
import type { AppEntry, AppsResult, AppsScanProgress } from '@shared/types'
import { errText, formatClock } from '../lib'
import { useApp } from '../state'
import {
  AppIcon,
  Badge,
  Callout,
  DeviceMissing,
  InfoField,
  Modal,
  PageHeader,
  Segmented,
  Spinner,
  useUi
} from '../ui'

type AppTab = 'all' | 'third' | 'system'

export default function AppsPage(): ReactNode {
  const app = useApp()
  const { toast, confirm } = useUi()
  const selected = app.device?.selected ?? null
  const hasDevice = Boolean(selected && app.device?.info)
  const activeSerial = hasDevice ? selected : null

  const [result, setResult] = useState<AppsResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState<AppsScanProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<AppTab>('all')
  const [query, setQuery] = useState('')
  const [modalEntry, setModalEntry] = useState<AppEntry | null>(null)
  const [launching, setLaunching] = useState<string | null>(null)
  const [modalBusy, setModalBusy] = useState<string | null>(null)
  const requestRef = useRef(0)

  const load = useCallback(
    async (force: boolean): Promise<void> => {
      if (!activeSerial) return
      const request = ++requestRef.current
      setLoading(true)
      setError(null)
      setProgress(null)
      if (force) setResult(null)
      try {
        const next = await window.toolbox.getApps(force)
        if (requestRef.current !== request) return
        setResult(next)
      } catch (caught) {
        if (requestRef.current !== request) return
        setError(errText(caught))
        if (force) setResult(null)
      } finally {
        if (requestRef.current === request) setLoading(false)
      }
    },
    [activeSerial]
  )

  useEffect(() => {
    setResult(null)
    setModalEntry(null)
    setError(null)
    setProgress(null)
    void load(false)
    return () => {
      requestRef.current++
    }
  }, [activeSerial, load])

  useEffect(() => {
    return window.toolbox.onAppsProgress((next) => {
      if (next.serial === activeSerial) setProgress(next)
    })
  }, [activeSerial])

  const apps = useMemo(() => result?.apps ?? [], [result])
  const counts = useMemo(() => {
    const system = apps.filter((item) => item.system).length
    return { all: apps.length, system, third: apps.length - system }
  }, [apps])
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return apps.filter((item) => {
      if (tab === 'third' && item.system) return false
      if (tab === 'system' && !item.system) return false
      if (!keyword) return true
      return item.label.toLowerCase().includes(keyword) || item.bundleName.toLowerCase().includes(keyword)
    })
  }, [apps, tab, query])

  if (!selected || !app.device?.info) {
    return (
      <>
        <PageHeader title="应用管理" desc="读取可启动的应用，启动、停止或清理数据" />
        <DeviceMissing />
      </>
    )
  }

  const percent = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0

  const openApp = async (entry: AppEntry): Promise<void> => {
    if (launching) return
    setLaunching(entry.bundleName)
    try {
      await window.toolbox.launchApp(entry.bundleName)
      toast(`已打开「${entry.label}」`, 'ok')
      if (modalEntry?.bundleName === entry.bundleName) setModalEntry(null)
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setLaunching(null)
    }
  }

  const runModalAction = async (kind: 'stop' | 'cache' | 'data' | 'uninstall', entry: AppEntry): Promise<void> => {
    if (modalBusy) return
    if (kind === 'data') {
      const ok = await confirm({
        title: `清除「${entry.label}」的全部数据？`,
        message: '应用内的账号登录、设置和本地文件都会被删除，且无法恢复。',
        detail: entry.bundleName,
        confirmText: '清除数据',
        tone: 'danger'
      })
      if (!ok) return
    }
    if (kind === 'uninstall') {
      const ok = await confirm({
        title: `卸载「${entry.label}」？`,
        message: '应用将从手机中卸载，应用内数据也会一并删除。',
        detail: entry.bundleName,
        confirmText: '卸载应用',
        tone: 'danger'
      })
      if (!ok) return
    }

    setModalBusy(kind)
    try {
      if (kind === 'stop') {
        await window.toolbox.stopApp(entry.bundleName)
        toast(`已强行停止「${entry.label}」`, 'ok')
      } else if (kind === 'cache') {
        await window.toolbox.clearAppCache(entry.bundleName)
        toast(`已清除「${entry.label}」的缓存`, 'ok')
      } else if (kind === 'data') {
        await window.toolbox.clearAppData(entry.bundleName)
        toast(`已清除「${entry.label}」的应用数据`, 'ok')
      } else {
        await window.toolbox.uninstallApp(entry.bundleName)
        toast(`已卸载「${entry.label}」`, 'ok')
        setResult((previous) =>
          previous ? { ...previous, apps: previous.apps.filter((item) => item.bundleName !== entry.bundleName) } : previous
        )
        setModalEntry(null)
      }
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setModalBusy(null)
    }
  }

  return (
    <>
      <PageHeader
        title="应用管理"
        desc="读取可启动的应用，启动、停止或清理数据"
        actions={
          result && !loading ? (
            <Badge tone="info">
              共 {counts.all} 个应用 · 第三方 {counts.third} 个
            </Badge>
          ) : undefined
        }
      />

      {!result && loading && (
        <div className="card apps-loading">
          <Spinner size={28} />
          <h2>读取应用列表</h2>
          <p>
            {progress && progress.total > 0
              ? `正在读取应用信息 ${progress.done} / ${progress.total}`
              : '正在读取手机上的已安装应用…'}
          </p>
          <div className="progress progress-wide">
            <span style={{ width: `${percent}%` }} />
          </div>
          <span className="small muted">首次读取需要一点时间，之后会使用本地缓存</span>
        </div>
      )}

      {!result && !loading && error && (
        <div className="card apps-loading">
          <div className="apps-error-icon">
            <AlertTriangle size={26} />
          </div>
          <h2>读取应用列表失败</h2>
          <p className="apps-error-text">{error}</p>
          <button type="button" className="btn btn-primary" onClick={() => void load(true)}>
            <RefreshCw size={15} /> 重新读取
          </button>
        </div>
      )}

      {result && (
        <section className="card apps-card">
          <div className="apps-toolbar">
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: 'all', label: '全部', count: counts.all },
                { value: 'third', label: '第三方', count: counts.third },
                { value: 'system', label: '系统', count: counts.system }
              ]}
            />
            <div className="toolbar-spacer" />
            <div className="search-box">
              <Search size={15} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索应用名或包名"
                spellCheck={false}
                aria-label="搜索应用名或包名"
              />
            </div>
            <button type="button" className="btn btn-secondary" onClick={() => void load(true)} disabled={loading}>
              {loading ? <Spinner /> : <RefreshCw size={15} />}
              刷新
            </button>
          </div>
          <div className="apps-summary">
            <span>
              显示 {filtered.length} 个应用 · 共 {result.apps.length} 个可启动应用
            </span>
            <span>
              {formatClock(result.scannedAt, false)} 读取{result.fromCache ? ' · 来自本地缓存' : ''}
            </span>
          </div>

          {filtered.length === 0 ? (
            <div className="app-empty">
              <Package size={30} strokeWidth={1.6} />
              <p>没有匹配的应用</p>
              <span>换个关键词，或切换到其他分类。</span>
            </div>
          ) : (
            <div className="app-list">
              {filtered.map((entry) => (
                <div className="app-row" key={entry.bundleName}>
                  <AppIcon label={entry.label} size={42} />
                  <button
                    type="button"
                    className="app-ident"
                    onClick={() => setModalEntry(entry)}
                    title="查看应用详情"
                  >
                    <span className="app-name">
                      <span className="app-name-text">{entry.label}</span>
                      {entry.system && <span className="tag-soft">系统</span>}
                    </span>
                    <span className="app-bundle">
                      {entry.bundleName}
                      {entry.versionName ? ` · v${entry.versionName}` : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={!entry.mainAbility || launching !== null}
                    title={!entry.mainAbility ? '该应用没有可用的启动入口' : '在手机上打开应用'}
                    onClick={() => void openApp(entry)}
                  >
                    {launching === entry.bundleName ? <Spinner /> : <Play size={14} />}
                    打开
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setModalEntry(entry)}
                    aria-label={`${entry.label} 的应用详情`}
                    title="应用详情"
                  >
                    <MoreHorizontal size={19} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {modalEntry && (
        <Modal
          title={
            <span className="modal-app-title">
              <AppIcon label={modalEntry.label} size={38} />
              <span>{modalEntry.label}</span>
            </span>
          }
          subtitle={modalEntry.bundleName}
          width={620}
          onClose={() => {
            if (!modalBusy && !launching) setModalEntry(null)
          }}
        >
          <div className="app-detail-tags">
            <Badge tone={modalEntry.system ? 'info' : 'accent'}>{modalEntry.system ? '系统应用' : '第三方应用'}</Badge>
            {modalEntry.versionName && <Badge tone="muted">版本 {modalEntry.versionName}</Badge>}
          </div>
          <div className="modal-info-grid">
            <InfoField label="应用名称" value={modalEntry.label} />
            <InfoField label="包名" value={modalEntry.bundleName} mono />
            <InfoField label="版本" value={modalEntry.versionName || '--'} />
            <InfoField label="启动入口" value={modalEntry.mainAbility || '未提供'} mono />
          </div>
          {!modalEntry.mainAbility && (
            <Callout tone="warn">这个应用没有提供给 HDC 的启动入口，可以从手机桌面手动打开。</Callout>
          )}
          {modalEntry.system && (
            <Callout tone="info">为保护系统应用，这里只支持打开、强行停止和清除缓存，不支持清除数据或卸载。</Callout>
          )}
          <div className="app-action-grid">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!modalEntry.mainAbility || launching !== null || modalBusy !== null}
              onClick={() => void openApp(modalEntry)}
            >
              {launching === modalEntry.bundleName ? <Spinner /> : <Play size={15} />}
              打开应用
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={modalBusy !== null || launching !== null}
              onClick={() => void runModalAction('stop', modalEntry)}
            >
              {modalBusy === 'stop' ? <Spinner /> : <StopCircle size={15} />}
              强行停止
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={modalBusy !== null || launching !== null}
              onClick={() => void runModalAction('cache', modalEntry)}
            >
              {modalBusy === 'cache' ? <Spinner /> : <Eraser size={15} />}
              清除缓存
            </button>
            <button
              type="button"
              className="btn btn-danger-outline"
              disabled={modalEntry.system || modalBusy !== null || launching !== null}
              title={modalEntry.system ? '系统应用不支持清除数据' : '清除应用内的所有数据'}
              onClick={() => void runModalAction('data', modalEntry)}
            >
              {modalBusy === 'data' ? <Spinner /> : <Eraser size={15} />}
              清除数据
            </button>
            <button
              type="button"
              className="btn btn-danger-outline span-2"
              disabled={modalEntry.system || modalBusy !== null || launching !== null}
              title={modalEntry.system ? '系统应用不支持在工具箱内卸载' : '从手机卸载这个应用'}
              onClick={() => void runModalAction('uninstall', modalEntry)}
            >
              {modalBusy === 'uninstall' ? <Spinner /> : <Trash2 size={15} />}
              卸载应用
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
