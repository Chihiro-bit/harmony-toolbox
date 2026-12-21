import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Battery,
  BatteryCharging,
  Clock,
  Cpu,
  HardDrive,
  MemoryStick,
  Pause,
  Play,
  Thermometer,
  Wifi
} from 'lucide-react'
import type { MonitorSample } from '@shared/types'
import { TrendChart, type ChartPoint } from '../charts'
import {
  batteryHealthLabel,
  clamp,
  errText,
  formatBytes,
  formatClock,
  formatRate,
  usagePercent
} from '../lib'
import { useApp } from '../state'
import { Badge, Callout, DeviceMissing, PageHeader, Segmented, Spinner, useUi } from '../ui'

const SAMPLE_INTERVAL_MS = 2500
const MAX_POINTS = 360

type MetricKey = 'battery' | 'temp' | 'cpu' | 'memory'

const METRICS: Record<
  MetricKey,
  {
    label: string
    color: string
    minSpan: number
    maxBound: number
    decimals: number
    get: (sample: MonitorSample) => number | null
  }
> = {
  battery: {
    label: '电量',
    color: '#10b981',
    minSpan: 8,
    maxBound: 100,
    decimals: 0,
    get: (sample) => sample.battery.capacity
  },
  temp: {
    label: '温度',
    color: '#f97316',
    minSpan: 4,
    maxBound: 90,
    decimals: 1,
    get: (sample) => sample.battery.temperature
  },
  cpu: {
    label: 'CPU',
    color: '#2563eb',
    minSpan: 10,
    maxBound: 100,
    decimals: 0,
    get: (sample) => sample.cpuPercent
  },
  memory: {
    label: '内存',
    color: '#8b5cf6',
    minSpan: 10,
    maxBound: 100,
    decimals: 0,
    get: (sample) => usagePercent(sample.memoryUsedBytes, sample.memoryTotalBytes)
  }
}

function mergeSamples(previous: MonitorSample[], incoming: MonitorSample[]): MonitorSample[] {
  const map = new Map<number, MonitorSample>()
  for (const sample of [...previous, ...incoming]) map.set(sample.time, sample)
  return [...map.values()].sort((a, b) => a.time - b.time).slice(-MAX_POINTS)
}

function MetricCard({
  icon,
  label,
  value,
  unit,
  hint,
  tone = 'blue'
}: {
  icon: ReactNode
  label: string
  value: string
  unit?: string
  hint: ReactNode
  tone?: 'blue' | 'green' | 'orange' | 'violet'
}): ReactNode {
  return (
    <div className="card metric-card">
      <div className="metric-head">
        <span className="metric-label">{label}</span>
        <span className={`metric-icon metric-icon-${tone}`}>{icon}</span>
      </div>
      <div className="metric-value">
        {value}
        {unit && <span>{unit}</span>}
      </div>
      <div className="metric-hint">{hint}</div>
    </div>
  )
}

export default function MonitorPage(): ReactNode {
  const app = useApp()
  const { toast } = useUi()
  const selected = app.device?.selected ?? null
  const hasDevice = Boolean(selected && app.device?.info)
  const activeSerial = hasDevice ? selected : null

  const [samples, setSamples] = useState<MonitorSample[]>([])
  const [paused, setPaused] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [metric, setMetric] = useState<MetricKey>('battery')

  useEffect(() => {
    if (!activeSerial) {
      setSamples([])
      return
    }
    let cancelled = false
    setSamples([])
    setError(null)
    window.toolbox
      .getMonitorHistory()
      .then((history) => {
        if (!cancelled) setSamples((previous) => mergeSamples(history, previous))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [activeSerial])

  useEffect(() => {
    if (!activeSerial || paused) return
    let cancelled = false
    let timer = 0
    const loop = async (): Promise<void> => {
      try {
        const sample = await window.toolbox.sampleMonitor()
        if (cancelled) return
        setSamples((previous) => mergeSamples(previous, [sample]))
        setError(null)
      } catch (caught) {
        if (!cancelled) setError(errText(caught))
      } finally {
        if (!cancelled) timer = window.setTimeout(() => void loop(), SAMPLE_INTERVAL_MS)
      }
    }
    void loop()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [activeSerial, paused])

  useEffect(() => {
    setPaused(false)
    setMetric('battery')
  }, [activeSerial])

  if (!hasDevice) {
    return (
      <>
        <PageHeader title="电量与性能" desc="查看电量、温度、CPU、内存和网络趋势" />
        <DeviceMissing />
      </>
    )
  }

  const current = samples[samples.length - 1] ?? null
  const battery = current?.battery
  const BatteryIcon = battery?.charging ? BatteryCharging : Battery
  const temperature = battery?.temperature ?? null
  const memoryPercent = current ? usagePercent(current.memoryUsedBytes, current.memoryTotalBytes) : 0
  const storagePercent = current ? usagePercent(current.storageUsedBytes, current.storageTotalBytes) : 0
  const storageFree = current ? Math.max(0, current.storageTotalBytes - current.storageUsedBytes) : 0
  const tempHigh = temperature != null && temperature >= 43
  const cpuHigh = current?.cpuPercent != null && current.cpuPercent >= 85

  const config = METRICS[metric]
  const points: ChartPoint[] = samples
    .map((sample) => {
      const value = config.get(sample)
      return value == null || !Number.isFinite(value) ? null : { t: sample.time, v: value }
    })
    .filter((point): point is ChartPoint => point !== null)
  const lastSample = samples[samples.length - 1]
  const currentMetricValue = lastSample ? config.get(lastSample) : null

  return (
    <>
      <PageHeader
        title="电量与性能"
        desc="查看电量、温度、CPU、内存和网络趋势"
        actions={
          <div className="head-actions">
            <Badge tone={paused ? 'muted' : 'ok'} dot>
              {paused ? '采样已暂停' : `每 ${SAMPLE_INTERVAL_MS / 1000} 秒采样`}
            </Badge>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setPaused((value) => !value)
                toast(paused ? '继续采样' : '已暂停采样', 'info')
              }}
            >
              {paused ? <Play size={15} /> : <Pause size={15} />}
              {paused ? '继续采样' : '暂停采样'}
            </button>
          </div>
        }
      />

      {error && (
        <Callout tone="warn" className="page-gap">
          本次采样失败：{error}
          {current ? '，图表保留上一次成功的数据。' : ''}
        </Callout>
      )}

      <div className="metric-grid">
        <MetricCard
          icon={<BatteryIcon size={20} />}
          label="电量"
          tone="green"
          value={battery?.capacity != null ? String(Math.round(battery.capacity)) : '--'}
          unit="%"
          hint={battery?.charging ? `已连接电源${battery.technology ? ` · ${battery.technology}` : ''}` : battery ? '正在使用电池' : '等待采样'}
        />
        <MetricCard
          icon={<Thermometer size={20} />}
          label="电池温度"
          tone="orange"
          value={temperature != null ? temperature.toFixed(1) : '--'}
          unit="°C"
          hint={temperature == null ? '等待采样' : tempHigh ? '温度偏高，留意后台应用' : '电池实时温度'}
        />
        <MetricCard
          icon={<Cpu size={20} />}
          label="CPU 使用率"
          tone="blue"
          value={current?.cpuPercent != null ? String(Math.round(current.cpuPercent)) : '--'}
          unit="%"
          hint={
            current
              ? current.cpuPercent == null
                ? `${current.cpuCores} 核 · 等待下一次采样`
                : `${current.cpuCores} 核 · 全系统实时占用${cpuHigh ? '（偏高）' : ''}`
              : '等待采样'
          }
        />
        <MetricCard
          icon={<MemoryStick size={20} />}
          label="运行内存"
          tone="violet"
          value={current ? String(Math.round(memoryPercent)) : '--'}
          unit="%"
          hint={current ? `${formatBytes(current.memoryUsedBytes)} / ${formatBytes(current.memoryTotalBytes)}` : '等待采样'}
        />
      </div>

      <section className="card chart-card">
        <div className="chart-head">
          <div>
            <h2>趋势</h2>
            <p>打开本页时持续采样，最多保留最近 15 分钟的数据</p>
          </div>
          <Segmented
            value={metric}
            onChange={setMetric}
            options={[
              { value: 'battery', label: '电量' },
              { value: 'temp', label: '温度' },
              { value: 'cpu', label: 'CPU' },
              { value: 'memory', label: '内存' }
            ]}
          />
        </div>
        {points.length === 0 ? (
          <div className="chart-empty">
            <Spinner size={22} />
            <span>{paused ? '采样已暂停，继续采样后开始记录趋势。' : '正在等待第一批采样数据…'}</span>
          </div>
        ) : (
          <>
            <TrendChart
              points={points}
              color={config.color}
              minSpan={config.minSpan}
              maxBound={config.maxBound}
              decimals={config.decimals}
            />
            <div className="chart-foot">
              <span>
                {config.label}
                {currentMetricValue != null ? `当前 ${config.decimals > 0 ? currentMetricValue.toFixed(config.decimals) : Math.round(currentMetricValue)}${metric === 'temp' ? '°C' : '%'}` : ''}
              </span>
              <span>
                {points.length} 个采样点 · {formatClock(points[0].t)} – {formatClock(points[points.length - 1].t)}
              </span>
            </div>
            {points.length < 2 && <div className="chart-tip">继续采样几秒后将绘制趋势曲线。</div>}
          </>
        )}
      </section>

      <section className="card monitor-details">
        <div className="section-heading">
          <h2>系统详情</h2>
          <span className="section-hint">
            <Clock size={13} /> {current ? `${formatClock(current.time)} 更新` : '等待采样'}
          </span>
        </div>
        <div className="detail-grid">
          <div className="detail-block">
            <h3>电池</h3>
            <dl className="detail-list">
              <div>
                <dt>充电状态</dt>
                <dd>{battery ? (battery.charging ? '已连接电源' : '正在使用电池') : '--'}</dd>
              </div>
              <div>
                <dt>实时电流</dt>
                <dd>{battery?.currentMa != null ? `${battery.currentMa} mA` : '--'}</dd>
              </div>
              <div>
                <dt>电池电压</dt>
                <dd>{battery?.voltageV != null ? `${battery.voltageV.toFixed(3)} V` : '--'}</dd>
              </div>
              <div>
                <dt>健康状态</dt>
                <dd>{batteryHealthLabel(battery?.healthState ?? null)}</dd>
              </div>
              <div>
                <dt>电池材料</dt>
                <dd>{battery?.technology ?? '--'}</dd>
              </div>
            </dl>
          </div>

          <div className="detail-block">
            <h3>存储空间</h3>
            {current ? (
              <>
                <div className="storage-figure">
                  <strong>{formatBytes(current.storageUsedBytes, 0)}</strong>
                  <span>已用，共 {formatBytes(current.storageTotalBytes, 0)}</span>
                </div>
                <div className="progress progress-wide">
                  <span style={{ width: `${clamp(storagePercent, 0, 100)}%` }} />
                </div>
                <div className="storage-meta">
                  <span>已用 {storagePercent.toFixed(1)}%</span>
                  <span>可用 {formatBytes(storageFree, 0)}</span>
                </div>
                <div className="detail-note">
                  <HardDrive size={14} /> 数据分区 /data 的已用与剩余空间
                </div>
              </>
            ) : (
              <p className="detail-placeholder">等待采样…</p>
            )}
          </div>

          <div className="detail-block">
            <h3>实时网速</h3>
            <div className="net-row">
              <span className="net-icon net-down">
                <ArrowDown size={16} />
              </span>
              <div>
                <span>下行</span>
                <strong>{current ? formatRate(current.netRxBps) : '--'}</strong>
              </div>
            </div>
            <div className="net-row">
              <span className="net-icon net-up">
                <ArrowUp size={16} />
              </span>
              <div>
                <span>上行</span>
                <strong>{current ? formatRate(current.netTxBps) : '--'}</strong>
              </div>
            </div>
            <div className="detail-note">
              <Wifi size={14} /> 所有网络接口的实时速率，不含回环接口
            </div>
          </div>
        </div>
        <Callout tone="info" className="monitor-callout">
          CPU 使用率与实时网速由相邻两次系统计数计算，首次采样以及间隔超过 20 秒后显示为“--”；系统详情来自 BatteryService、/proc 与 df。
        </Callout>
      </section>
    </>
  )
}
