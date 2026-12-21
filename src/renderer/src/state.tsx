import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import type { AppSettings, DeviceState, LogEntry, PageId } from '@shared/types'
import { resolveTheme } from './lib'

interface AppContextValue {
  device: DeviceState | null
  logs: LogEntry[]
  settings: AppSettings
  page: PageId
  go: (page: PageId) => void
  saveSettings: (settings: AppSettings) => Promise<AppSettings>
  refreshSettings: () => Promise<void>
  refreshDevice: () => Promise<DeviceState>
  selectDevice: (serial: string) => Promise<DeviceState>
  clearLogs: () => Promise<void>
}

const AppContext = createContext<AppContextValue | null>(null)

export function useApp(): AppContextValue {
  const value = useContext(AppContext)
  if (!value) throw new Error('useApp 必须在 AppProvider 内使用')
  return value
}

function mergeLogs(previous: LogEntry[], incoming: LogEntry[]): LogEntry[] {
  const map = new Map<number, LogEntry>()
  for (const entry of previous) map.set(entry.id, entry)
  for (const entry of incoming) map.set(entry.id, entry)
  return [...map.values()].sort((a, b) => a.id - b.id).slice(-400)
}

export function AppProvider({ children }: { children: ReactNode }): ReactNode {
  const [device, setDevice] = useState<DeviceState | null>(null)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [settings, setSettings] = useState<AppSettings>({ theme: 'system', hdcPath: '' })
  const [page, setPage] = useState<PageId>('overview')

  useEffect(() => window.toolbox.onSettingsChanged(setSettings), [])

  useEffect(() => {
    let alive = true
    window.toolbox
      .getDeviceState()
      .then((state) => {
        if (alive) setDevice(state)
      })
      .catch(() => {})
    const off = window.toolbox.onDeviceState((state) => setDevice(state))
    return () => {
      alive = false
      off()
    }
  }, [])

  useEffect(() => {
    let alive = true
    window.toolbox
      .getLogs()
      .then((initial) => {
        if (alive) setLogs((previous) => mergeLogs(previous, initial))
      })
      .catch(() => {})
    const off = window.toolbox.onLog((entry) => setLogs((previous) => mergeLogs(previous, [entry])))
    return () => {
      alive = false
      off()
    }
  }, [])

  useEffect(() => {
    let alive = true
    window.toolbox
      .getSettings()
      .then((value) => {
        if (alive) setSettings(value)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    const apply = (): void => {
      const resolved = resolveTheme(settings.theme)
      document.documentElement.dataset.theme = resolved
      document.documentElement.style.colorScheme = resolved
    }
    apply()
    if (settings.theme !== 'system') return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [settings.theme])

  const go = useCallback((next: PageId) => setPage(next), [])

  const saveSettings = useCallback(async (next: AppSettings) => {
    const saved = await window.toolbox.saveSettings(next)
    setSettings(saved)
    return saved
  }, [])

  const refreshSettings = useCallback(async () => {
    const fresh = await window.toolbox.getSettings()
    setSettings(fresh)
  }, [])

  const refreshDevice = useCallback(async () => {
    const state = await window.toolbox.refreshDevices()
    setDevice(state)
    return state
  }, [])

  const selectDevice = useCallback(async (serial: string) => {
    const state = await window.toolbox.selectDevice(serial)
    setDevice(state)
    return state
  }, [])

  const clearLogs = useCallback(async () => {
    await window.toolbox.clearLogs()
    setLogs([])
  }, [])

  const value = useMemo<AppContextValue>(
    () => ({
      device,
      logs,
      settings,
      page,
      go,
      saveSettings,
      refreshSettings,
      refreshDevice,
      selectDevice,
      clearLogs
    }),
    [device, logs, settings, page, go, saveSettings, refreshSettings, refreshDevice, selectDevice, clearLogs]
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}
