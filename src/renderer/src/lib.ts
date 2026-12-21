import type { ThemeMode } from '@shared/types'

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

export function errText(error: unknown): string {
  let message = typeof error === 'string' ? error : error instanceof Error ? error.message : String(error ?? '')
  message = message
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!message) return '操作失败，请稍后重试。'
  return message.length > 500 ? `${message.slice(0, 500)}…` : message
}

export function formatBytes(bytes: number | null | undefined, digits?: number): string {
  if (bytes == null || !Number.isFinite(bytes)) return '--'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = Math.max(0, bytes)
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  const fixed = digits ?? (unit === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2)
  return `${value.toFixed(fixed)} ${units[unit]}`
}

export function formatRate(bytesPerSecond: number | null | undefined): string {
  if (bytesPerSecond == null || !Number.isFinite(bytesPerSecond)) return '--'
  return `${formatBytes(Math.max(0, bytesPerSecond))}/s`
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatClock(time: number, withSeconds = true): string {
  const date = new Date(time)
  const base = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  return withSeconds ? `${base}:${pad(date.getSeconds())}` : base
}

export function formatDateTime(time: number): string {
  const date = new Date(time)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function fileStamp(time = Date.now()): string {
  const date = new Date(time)
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

export function usagePercent(used: number, total: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return 0
  return Math.max(0, Math.min(100, (used / total) * 100))
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

/** 把 `const.ohos.fullname` 这类值整理成更适合界面展示的系统名。 */
export function systemName(osFullName: string, osVersion: string): string {
  const raw = (osFullName || '').trim()
  if (!raw) return osVersion || '--'
  return raw.replace(/-/g, ' ').replace(/\s+/g, ' ')
}

export function batteryHealthLabel(state: number | null): string {
  if (state == null) return '--'
  const map: Record<number, string> = {
    1: '良好',
    2: '一般',
    3: '较差',
    4: '过温',
    5: '过压',
    6: '低温',
    7: '未知'
  }
  return map[state] ?? `状态 ${state}`
}
