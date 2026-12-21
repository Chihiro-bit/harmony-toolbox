import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import {
  Activity,
  ArrowRight,
  Battery,
  BatteryCharging,
  Boxes,
  HardDrive,
  MonitorSmartphone,
  Smartphone,
  Thermometer,
  Wrench
} from 'lucide-react'
import type { Destination, MonitorSample } from '@shared/types'
import { formatBytes, systemName } from '../lib'
import { useApp } from '../state'
import { Badge, DeviceMissing, InfoField, PageHeader, useNavigate } from '../ui'

type Feature = {
  id: Destination
  title: string
  desc: string
  icon: ComponentType<{ size?: number; strokeWidth?: number }>
}

const FEATURES: Feature[] = [
  { id: 'screen', title: '屏幕控制', desc: '在独立窗口中投屏和操控手机', icon: MonitorSmartphone },
  { id: 'apps', title: '应用管理', desc: '查看已安装应用，启动、停止和清理', icon: Boxes },
  { id: 'monitor', title: '电量与性能', desc: '电量、温度、CPU、内存与网络趋势', icon: Activity },
  { id: 'tools', title: '系统工具', desc: '安装 HAP、截屏、唤醒与重启设备', icon: Wrench }
]

export default function OverviewPage(): ReactNode {
  const app = useApp()
  const navigate = useNavigate()
  const device = app.device
  const info = device?.info ?? null
  const serial = device?.selected ?? null
  const [sample, setSample] = useState<MonitorSample | null>(null)

  useEffect(() => {
    if (!serial) {
      setSample(null)
      return
    }
    let cancelled = false
    let timer = 0
    const loop = async (): Promise<void> => {
      try {
        const next = await window.toolbox.sampleMonitor()
        if (!cancelled) setSample(next)
      } catch {
        // 概览页的概览数据读取失败时保持上一份数据，不打断浏览
      } finally {
        if (!cancelled) timer = window.setTimeout(() => void loop(), 6000)
      }
    }
    void loop()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [serial])

  if (!device?.selected || !info) {
    return (
      <>
        <PageHeader title="概览" desc="连接手机后，这里会实时显示设备状态" />
        <DeviceMissing />
      </>
    )
  }

  const target = device.devices.find((item) => item.serial === device.selected)
  const displayName = info.marketName || info.model || device.selected
  const battery = sample?.battery
  const BatteryIcon = battery?.charging ? BatteryCharging : Battery
  const temperature = battery?.temperature
  const storage = sample ? `${formatBytes(sample.storageUsedBytes, 0)} / ${formatBytes(sample.storageTotalBytes, 0)}` : '--'

  return (
    <>
      <PageHeader
        title="概览"
        desc="连接手机后，这里会实时显示设备状态"
        actions={<Badge tone="ok" dot>HDC 已就绪</Badge>}
      />

      <section className="card hero-card">
        <div className="hero-top">
          <div className="device-tile">
            <Smartphone size={32} strokeWidth={1.8} />
          </div>
          <div className="hero-ident">
            <div className="hero-title">
              <span>{displayName}</span>
              <Badge tone="ok" dot>已连接</Badge>
            </div>
            <div className="hero-sub">
              {info.brand || '鸿蒙设备'} · {info.deviceType || 'phone'} · {device.selected}
            </div>
          </div>
          <div className="hero-chips">
            <div className="metric-chip" title={battery?.charging ? '已连接电源' : '使用电池供电'}>
              <BatteryIcon size={16} />
              <strong>{battery?.capacity != null ? `${battery.capacity}%` : '--'}</strong>
              <span>{battery?.charging ? '充电中' : '电量'}</span>
            </div>
            <div className="metric-chip" title="电池温度">
              <Thermometer size={16} />
              <strong>{temperature != null ? `${temperature.toFixed(1)}°C` : '--'}</strong>
              <span>温度</span>
            </div>
            <div className="metric-chip" title="已用 / 总存储空间">
              <HardDrive size={16} />
              <strong>{storage}</strong>
              <span>存储</span>
            </div>
          </div>
        </div>
        <div className="hero-divider" />
        <div className="info-grid">
          <InfoField label="设备型号" value={info.model} />
          <InfoField label="品牌" value={info.brand} />
          <InfoField label="系统" value={systemName(info.osFullName, info.osVersion)} />
          <InfoField label="系统版本" value={info.softwareVersion} />
          <InfoField
            label="API / 芯片架构"
            value={[info.apiVersion ? `API ${info.apiVersion}` : '', info.abi].filter(Boolean).join(' · ')}
          />
          <InfoField label="安全补丁" value={info.securityPatch} />
          <InfoField label="序列号" value={info.serial} mono />
          <InfoField label="连接方式" value={[target?.transport?.toUpperCase(), 'HDC'].filter(Boolean).join(' · ')} />
        </div>
        {device.infoError && <div className="hero-error">{device.infoError}</div>}
      </section>

      <div className="section-title">
        <h2>常用功能</h2>
        <span>全部能力通过 HDC 在手机上执行，无需 Root</span>
      </div>
      <div className="feature-grid">
        {FEATURES.map((feature) => {
          const Icon = feature.icon
          return (
            <button
              key={feature.id}
              type="button"
              className="feature-card"
              onClick={() => navigate(feature.id)}
            >
              <span className="feature-icon">
                <Icon size={21} strokeWidth={1.9} />
              </span>
              <span className="feature-text">
                <strong>{feature.title}</strong>
                <span>{feature.desc}</span>
              </span>
              <ArrowRight size={18} className="feature-arrow" />
            </button>
          )
        })}
      </div>
    </>
  )
}
