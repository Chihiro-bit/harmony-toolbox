import {
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import {
  FileDown,
  RefreshCw,
  ScrollText,
  Search
} from 'lucide-react'
import { hilogTimestamp, parseHilogLine } from '@shared/hilog'
import { errText, fileStamp, formatClock } from '../lib'
import { useApp } from '../state'
import {
  Badge,
  Callout,
  DeviceMissing,
  PageHeader,
  Segmented,
  Spinner,
  Switch,
  useUi
} from '../ui'

type LevelFilter = 'all' | 'E' | 'W' | 'I' | 'D'

const LOG_LINE_COUNT = 450
const REFRESH_DELAY_MS = 3000

export default function SystemLogsPage(): ReactNode {
  const app = useApp()
  const { toast } = useUi()
  const selected = app.device?.selected ?? null
  const hasDevice = Boolean(selected && app.device?.info)
  const activeSerial = hasDevice ? selected : null

  const [lines, setLines] = useState<string[] | null>(null)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [fetchedAt, setFetchedAt] = useState(0)
  const [level, setLevel] = useState<LevelFilter>('all')
  const [query, setQuery] = useState('')
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [nonce, setNonce] = useState(0)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    setLines(null)
    setFetchError(null)
    setFetchedAt(0)
  }, [activeSerial])

  useEffect(() => {
    if (!activeSerial) return
    let cancelled = false
    let timer = 0
    const loop = async (): Promise<void> => {
      if (cancelled) return
      setRefreshing(true)
      try {
        const result = await window.toolbox.fetchHilog(LOG_LINE_COUNT)
        if (cancelled) return
        setLines(result.lines)
        setFetchedAt(result.fetchedAt)
        setFetchError(null)
      } catch (caught) {
        if (!cancelled) setFetchError(errText(caught))
      } finally {
        if (!cancelled) {
          setRefreshing(false)
          if (autoRefresh) timer = window.setTimeout(() => void loop(), REFRESH_DELAY_MS)
        }
      }
    }
    void loop()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [activeSerial, autoRefresh, nonce])

  const parsed = useMemo(() => (lines ?? []).map(parseHilogLine), [lines])
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return parsed.filter((line) => {
      if (level !== 'all') {
        if (level === 'E') {
          if (line.level !== 'E' && line.level !== 'F') return false
        } else if (line.level !== level) {
          return false
        }
      }
      if (keyword && !line.raw.toLowerCase().includes(keyword)) return false
      return true
    })
  }, [parsed, level, query])

  if (!selected || !app.device?.info) {
    return (
      <>
        <PageHeader title="系统日志" desc="读取手机 hilog 日志缓冲区，按级别与关键词筛选" />
        <DeviceMissing />
      </>
    )
  }

  const exportLogs = async (): Promise<void> => {
    if (filtered.length === 0) {
      toast('当前没有可导出的日志。', 'info')
      return
    }
    setExporting(true)
    try {
      const content = filtered.map((line) => line.raw).join('\n')
      const result = await window.toolbox.saveTextFile(content, `hilog-${fileStamp()}.txt`)
      if (result.saved) toast(`已导出 ${filtered.length} 行日志：${result.path}`, 'ok')
    } catch (caught) {
      toast(errText(caught), 'error')
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <PageHeader
        title="系统日志"
        desc="读取手机 hilog 日志缓冲区，按级别与关键词筛选"
        actions={
          <Badge tone={autoRefresh ? 'ok' : 'muted'} dot>
            {autoRefresh ? '每 3 秒自动刷新' : '自动刷新已关闭'}
          </Badge>
        }
      />

      <section className="card hilog-card">
        <div className="hilog-toolbar">
          <Segmented
            value={level}
            onChange={setLevel}
            options={[
              { value: 'all', label: '全部' },
              { value: 'E', label: '错误' },
              { value: 'W', label: '警告' },
              { value: 'I', label: '信息' },
              { value: 'D', label: '调试' }
            ]}
          />
          <div className="toolbar-spacer" />
          <div className="search-box">
            <Search size={15} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索日志内容、Tag 或 PID"
              spellCheck={false}
              aria-label="搜索日志"
            />
          </div>
          <label className="switch-field">
            <Switch checked={autoRefresh} onChange={setAutoRefresh} label="自动刷新" />
            <span>自动刷新</span>
          </label>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setNonce((value) => value + 1)}
            disabled={refreshing}
          >
            {refreshing ? <Spinner /> : <RefreshCw size={15} />}
            刷新
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void exportLogs()}
            disabled={exporting || filtered.length === 0}
          >
            {exporting ? <Spinner /> : <FileDown size={15} />}
            导出
          </button>
        </div>
        <div className="hilog-meta">
          <span>
            显示 {filtered.length} 行 / 读取 {lines?.length ?? 0} 行
            {level !== 'all' || query.trim() ? ' · 已应用筛选' : ''}
          </span>
          <span>{fetchedAt ? `${formatClock(fetchedAt)} 更新` : '尚未读取'}</span>
        </div>

        {fetchError && (
          <Callout tone="warn" className="hilog-callout">
            读取最新日志失败：{fetchError}
            {lines && lines.length > 0 ? '，当前显示上一次成功读取的日志。' : ''}
          </Callout>
        )}

        {lines === null && !fetchError && (
          <div className="hilog-state">
            <Spinner size={24} />
            <p>正在读取手机系统日志…</p>
            <span>首次读取 hilog 缓冲区可能需要一两秒。</span>
          </div>
        )}
        {lines === null && fetchError && (
          <div className="hilog-state">
            <ScrollText size={28} strokeWidth={1.6} />
            <p>暂时没有读到日志</p>
            <button type="button" className="btn btn-primary" onClick={() => setNonce((value) => value + 1)}>
              <RefreshCw size={15} /> 重试
            </button>
          </div>
        )}
        {lines !== null && filtered.length === 0 && (
          <div className="hilog-state">
            <ScrollText size={28} strokeWidth={1.6} />
            <p>{lines.length === 0 ? '日志缓冲区里暂时没有内容' : '没有匹配当前筛选的日志'}</p>
            <span>调整日志级别或搜索关键词后再试。</span>
          </div>
        )}
        {filtered.length > 0 && (
          <div className="hilog-view" role="log" aria-label="系统日志列表">
            {filtered.map((line, index) => {
              if (!line.valid) {
                return (
                  <div className="hilog-row hilog-row-raw" key={`${index}-${line.raw.slice(0, 24)}`}>
                    <span className="hilog-message">{line.raw}</span>
                  </div>
                )
              }
              const levelClass = line.level === 'F' ? 'fatal' : line.level.toLowerCase()
              return (
                <div className="hilog-row" key={`${index}-${line.raw.slice(0, 32)}`}>
                  <span className="hilog-time">{hilogTimestamp(line)}</span>
                  <span className={`log-level log-level-${levelClass}`} title={`级别 ${line.level}`}>
                    {line.level}
                  </span>
                  <span className="hilog-source" title={`${line.source} · PID ${line.pid} · TID ${line.tid}`}>
                    {line.source}
                  </span>
                  <span className="hilog-message">{line.message || line.raw}</span>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </>
  )
}
