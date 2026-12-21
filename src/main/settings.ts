import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { AppSettings, ThemeMode } from '@shared/types'

export interface StoredSettings extends AppSettings {
  preferredSerial?: string
}

const DEFAULTS: StoredSettings = { theme: 'system', hdcPath: '' }

function isTheme(value: unknown): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark'
}

export class SettingsStore {
  private value: StoredSettings = { ...DEFAULTS }

  constructor(private readonly file: string) {
    this.value = this.read()
  }

  private read(): StoredSettings {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<StoredSettings>
      return {
        theme: isTheme(raw.theme) ? raw.theme : DEFAULTS.theme,
        hdcPath: typeof raw.hdcPath === 'string' ? raw.hdcPath.trim() : '',
        preferredSerial: typeof raw.preferredSerial === 'string' && raw.preferredSerial.trim() ? raw.preferredSerial.trim() : undefined
      }
    } catch {
      return { ...DEFAULTS }
    }
  }

  get(): StoredSettings {
    return { ...this.value }
  }

  publicSettings(): AppSettings {
    return { theme: this.value.theme, hdcPath: this.value.hdcPath }
  }

  update(patch: Partial<StoredSettings>): StoredSettings {
    const next: StoredSettings = { ...this.value, ...patch }
    if (!isTheme(next.theme)) next.theme = DEFAULTS.theme
    next.hdcPath = typeof next.hdcPath === 'string' ? next.hdcPath.trim() : ''
    next.preferredSerial =
      typeof next.preferredSerial === 'string' && next.preferredSerial.trim() ? next.preferredSerial.trim() : undefined
    mkdirSync(dirname(this.file), { recursive: true })
    const temp = `${this.file}.${process.pid}.tmp`
    writeFileSync(temp, JSON.stringify(next, null, 2), 'utf8')
    renameSync(temp, this.file)
    this.value = next
    return { ...next }
  }
}
