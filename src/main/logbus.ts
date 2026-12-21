import { appendFile, mkdir, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { LogEntry, LogLevel } from '@shared/types'

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function dayStamp(time: number): string {
  const d = new Date(time)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function timeStamp(time: number): string {
  const d = new Date(time)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function sanitize(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 1200)
}

export class LogBus {
  private entries: LogEntry[] = []
  private seq = 1
  private dir: string | null = null
  private sender: ((entry: LogEntry) => void) | null = null

  async init(dir: string): Promise<void> {
    this.dir = dir
    try {
      await mkdir(dir, { recursive: true })
      await this.prune(dir)
    } catch {
      // 日志目录异常不影响主要功能
    }
  }

  setSender(sender: (entry: LogEntry) => void): void {
    this.sender = sender
  }

  getDir(): string | null {
    return this.dir
  }

  getEntries(): LogEntry[] {
    return [...this.entries]
  }

  add(level: LogLevel, rawText: string): LogEntry | null {
    const text = sanitize(rawText)
    if (!text) return null
    const entry: LogEntry = { id: this.seq++, time: Date.now(), level, text }
    this.entries.push(entry)
    if (this.entries.length > 400) this.entries.splice(0, this.entries.length - 400)
    try {
      this.sender?.(entry)
    } catch {
      // 窗口已销毁时忽略
    }
    if (this.dir) {
      const line = `[${dayStamp(entry.time)} ${timeStamp(entry.time)}] [${level.toUpperCase()}] ${text}\n`
      void appendFile(join(this.dir, `operation-${dayStamp(entry.time)}.log`), line, 'utf8').catch(() => {})
    }
    return entry
  }

  clear(): void {
    this.entries = []
  }

  private async prune(dir: string): Promise<void> {
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000
    try {
      const names = await readdir(dir)
      for (const name of names) {
        const m = /^operation-(\d{4})-(\d{2})-(\d{2})\.log$/.exec(name)
        if (!m) continue
        const stamp = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()
        if (Number.isFinite(stamp) && stamp < cutoff) {
          await unlink(join(dir, name)).catch(() => {})
        }
      }
    } catch {
      // 忽略清理失败
    }
  }
}
