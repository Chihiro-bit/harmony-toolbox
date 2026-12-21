import type { BatteryInfo, MonitorSample } from '@shared/types'
import type { HdcClient } from './hdc'

export interface RawMonitorMetrics {
  battery: BatteryInfo
  memoryTotalBytes: number
  memoryUsedBytes: number
  storageTotalBytes: number
  storageUsedBytes: number
  storageFreeBytes: number
  cpuCores: number
  cpuIdleTicks: number
  cpuTotalTicks: number
  netRxBytes: number
  netTxBytes: number
}

export const MONITOR_COMMAND = [
  'echo @@BAT@@',
  'hidumper -s BatteryService -a -i',
  'echo @@MEM@@',
  'head -5 /proc/meminfo',
  'echo @@DF@@',
  'df -k /data',
  'echo @@CPU@@',
  'grep -c "^cpu[0-9]" /proc/stat',
  'head -1 /proc/stat',
  'echo @@NET@@',
  'cat /proc/net/dev',
  'echo @@END@@'
].join('; ')

function section(output: string, start: string, end: string): string {
  const from = output.indexOf(start)
  if (from < 0) return ''
  const bodyStart = from + start.length
  const to = output.indexOf(end, bodyStart)
  return output.slice(bodyStart, to < 0 ? output.length : to)
}

function toNumber(value: string | undefined): number | null {
  if (value == null) return null
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? n : null
}

export function parseBatterySection(text: string): BatteryInfo {
  const fields = new Map<string, string>()
  for (const rawLine of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z][A-Za-z0-9]*):\s*(.*?)\s*$/.exec(rawLine)
    if (m && !fields.has(m[1])) fields.set(m[1], m[2])
  }
  const capacity = toNumber(fields.get('capacity'))
  const rawTemp = toNumber(fields.get('temperature'))
  const rawVoltage = toNumber(fields.get('voltage'))
  const technology = fields.get('technology')?.trim() || null
  const pluggedType = toNumber(fields.get('pluggedType'))
  return {
    capacity,
    charging: (pluggedType ?? 0) > 0,
    pluggedType,
    temperature: rawTemp == null ? null : rawTemp / 10,
    voltageV: rawVoltage == null ? null : rawVoltage / 1_000_000,
    currentMa: toNumber(fields.get('nowCurrent')),
    healthState: toNumber(fields.get('healthState')),
    technology
  }
}

function parseMemory(text: string): { total: number; used: number } {
  const totalKb = /MemTotal:\s+(\d+)\s*kB/.exec(text)
  const availableKb = /MemAvailable:\s+(\d+)\s*kB/.exec(text)
  if (!totalKb || !availableKb) throw new Error('未能读取内存信息。')
  const total = Number(totalKb[1]) * 1024
  const available = Number(availableKb[1]) * 1024
  return { total, used: Math.max(0, total - available) }
}

function parseStorage(text: string): { total: number; used: number; free: number } {
  for (const line of text.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/)
    if (cols.length < 5) continue
    const total = Number(cols[1])
    const used = Number(cols[2])
    const free = Number(cols[3])
    if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(used) || !Number.isFinite(free)) continue
    if (cols[cols.length - 1] !== '/data' && !line.includes('/data')) continue
    return { total: total * 1024, used: used * 1024, free: free * 1024 }
  }
  throw new Error('未能读取存储空间信息。')
}

function parseCpu(text: string): { cores: number; idle: number; total: number } {
  let cores = 0
  let idle = 0
  let total = 0
  let found = false
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (/^\d+$/.test(trimmed)) {
      cores = Number(trimmed)
      continue
    }
    if (!trimmed.startsWith('cpu ')) continue
    const values = trimmed.split(/\s+/).slice(1).map(Number).filter((value) => Number.isFinite(value))
    if (values.length < 5) continue
    total = values.slice(0, 8).reduce((sum, value) => sum + value, 0)
    idle = values[3] + (values[4] ?? 0)
    found = true
  }
  if (!found || total <= 0) throw new Error('未能读取 CPU 信息。')
  return { cores: cores > 0 ? cores : 1, idle, total }
}

function parseNet(text: string): { rx: number; tx: number } {
  let rx = 0
  let tx = 0
  for (const rawLine of text.split(/\r?\n/)) {
    const m = /^\s*([^:]+):\s*(.*)$/.exec(rawLine)
    if (!m) continue
    const name = m[1].trim()
    if (!name || name === 'lo') continue
    const values = m[2].trim().split(/\s+/).map(Number)
    if (values.length < 9) continue
    if (Number.isFinite(values[0])) rx += values[0]
    if (Number.isFinite(values[8])) tx += values[8]
  }
  return { rx, tx }
}

export function parseMonitorDump(output: string): RawMonitorMetrics {
  if (!output.includes('@@BAT@@') || !output.includes('@@MEM@@') || !output.includes('@@DF@@')) {
    throw new Error('系统返回的数据不完整，无法读取性能信息。')
  }
  const batteryText = section(output, '@@BAT@@', '@@MEM@@')
  const memoryText = section(output, '@@MEM@@', '@@DF@@')
  const storageText = section(output, '@@DF@@', '@@CPU@@')
  const cpuText = section(output, '@@CPU@@', '@@NET@@')
  const netText = section(output, '@@NET@@', '@@END@@')

  const battery = parseBatterySection(batteryText)
  if (battery.capacity == null) throw new Error('未能读取电池信息，请确认设备支持 BatteryService。')
  const memory = parseMemory(memoryText)
  const storage = parseStorage(storageText)
  const cpu = parseCpu(cpuText)
  const net = parseNet(netText)
  return {
    battery,
    memoryTotalBytes: memory.total,
    memoryUsedBytes: memory.used,
    storageTotalBytes: storage.total,
    storageUsedBytes: storage.used,
    storageFreeBytes: storage.free,
    cpuCores: cpu.cores,
    cpuIdleTicks: cpu.idle,
    cpuTotalTicks: cpu.total,
    netRxBytes: net.rx,
    netTxBytes: net.tx
  }
}

interface DeltaState {
  time: number
  idle: number
  total: number
  rx: number
  tx: number
}

function clampPercent(value: number): number {
  return Math.round(Math.max(0, Math.min(100, value)) * 10) / 10
}

export class MonitorService {
  private last = new Map<string, DeltaState>()
  private history = new Map<string, MonitorSample[]>()

  constructor(
    private readonly hdc: HdcClient,
    private readonly maxHistory = 360
  ) {}

  historyFor(serial: string): MonitorSample[] {
    return [...(this.history.get(serial) ?? [])]
  }

  async sample(serial: string): Promise<MonitorSample> {
    const output = await this.hdc.shell(serial, MONITOR_COMMAND, { timeoutMs: 15000, maxBuffer: 2 * 1024 * 1024 })
    const raw = parseMonitorDump(output)
    const now = Date.now()
    const previous = this.last.get(serial)
    let cpuPercent: number | null = null
    let netRxBps: number | null = null
    let netTxBps: number | null = null

    if (previous) {
      const elapsed = (now - previous.time) / 1000
      const totalDelta = raw.cpuTotalTicks - previous.total
      const idleDelta = raw.cpuIdleTicks - previous.idle
      if (elapsed >= 0.5 && elapsed <= 20 && totalDelta > 0) {
        cpuPercent = clampPercent((1 - idleDelta / totalDelta) * 100)
      }
      if (elapsed >= 0.5 && elapsed <= 20) {
        const rxDelta = raw.netRxBytes - previous.rx
        const txDelta = raw.netTxBytes - previous.tx
        if (rxDelta >= 0) netRxBps = Math.round(rxDelta / elapsed)
        if (txDelta >= 0) netTxBps = Math.round(txDelta / elapsed)
      }
    }

    this.last.set(serial, {
      time: now,
      idle: raw.cpuIdleTicks,
      total: raw.cpuTotalTicks,
      rx: raw.netRxBytes,
      tx: raw.netTxBytes
    })

    const sample: MonitorSample = {
      serial,
      time: now,
      battery: raw.battery,
      memoryTotalBytes: raw.memoryTotalBytes,
      memoryUsedBytes: raw.memoryUsedBytes,
      storageTotalBytes: raw.storageTotalBytes,
      storageUsedBytes: raw.storageUsedBytes,
      storageFreeBytes: raw.storageFreeBytes,
      cpuPercent,
      cpuCores: raw.cpuCores,
      netRxBps,
      netTxBps
    }

    const list = this.history.get(serial) ?? []
    list.push(sample)
    if (list.length > this.maxHistory) list.splice(0, list.length - this.maxHistory)
    this.history.set(serial, list)
    return sample
  }
}
