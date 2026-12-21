import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AppEntry, AppsResult, AppsScanProgress } from '@shared/types'
import type { HdcClient } from './hdc'

const CACHE_VERSION = 1
const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const SCAN_CONCURRENCY = 18

export interface LabelEntry {
  bundleName: string
  label: string
}

export interface RawAppMeta {
  mainAbility: string
  homeCount: number
  system: boolean
  versionName: string
}

interface CacheFile {
  version: number
  serial: string
  labelHash: string
  scannedAt: number
  totalLabels: number
  apps: AppEntry[]
}

export function isSafeBundleName(name: string): boolean {
  return typeof name === 'string' && name.length > 0 && name.length <= 200 && /^[A-Za-z0-9_][A-Za-z0-9_.]*$/.test(name)
}

export function isSafeAbilityName(name: string): boolean {
  return typeof name === 'string' && name.length > 0 && name.length <= 240 && /^[A-Za-z0-9_$][A-Za-z0-9_.$]*$/.test(name)
}

/** 生成尝试启动时使用的 ability 参数。部分系统应用的 mainAbility 是全限定名，部分只接受短名。 */
export function abilityCandidates(entry: AppEntry): string[] {
  const result: string[] = []
  const add = (value: string | undefined): void => {
    const name = (value ?? '').trim()
    if (isSafeAbilityName(name) && !result.includes(name)) result.push(name)
  }
  add(entry.launchArg)
  if (entry.mainAbility) {
    add(entry.mainAbility)
    if (entry.mainAbility.includes('.')) {
      add(entry.mainAbility.split('.').pop())
    } else {
      add(`${entry.bundleName}.${entry.mainAbility}`)
    }
  }
  return result
}

function normalizeLabel(raw: unknown, bundleName: string): string {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : bundleName
}

/** 解析 `bm dump -a -l` 的 JSON 数组输出，带正则兜底。 */
export function parseLabelList(output: string): LabelEntry[] {
  const start = output.indexOf('[')
  const end = output.lastIndexOf(']')
  let parsed: unknown = null
  if (start >= 0 && end > start) {
    try {
      parsed = JSON.parse(output.slice(start, end + 1))
    } catch {
      parsed = null
    }
  }
  const entries: LabelEntry[] = []
  const seen = new Set<string>()
  const push = (bundleValue: unknown, labelValue: unknown): void => {
    if (typeof bundleValue !== 'string') return
    const bundleName = bundleValue.trim()
    if (!bundleName || seen.has(bundleName)) return
    seen.add(bundleName)
    entries.push({ bundleName, label: normalizeLabel(labelValue, bundleName) })
  }
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (item && typeof item === 'object') {
        push((item as Record<string, unknown>).bundleName, (item as Record<string, unknown>).label)
      }
    }
  }
  if (entries.length === 0) {
    const re = /"bundleName"\s*:\s*"([^"]+)"\s*,\s*"label"\s*:\s*"((?:[^"\\]|\\.)*)"/g
    let m: RegExpExecArray | null
    while ((m = re.exec(output))) {
      let label = m[2]
      try {
        label = JSON.parse(`"${m[2]}"`)
      } catch {
        // 保留原始文本
      }
      push(m[1], label)
    }
  }
  return entries
}

/**
 * 设备端一次 dump 完成多项提取。先通过 tee 落到 /data/local/tmp（bm dump 直接重定向到文件会输出空），
 * 再用 grep/cut 读取，避免把数百 KB 的 JSON 传回电脑。
 */
export function buildMetaCommand(bundleName: string, index: number): string {
  const f = `/data/local/tmp/.htbox_meta_${index}`
  return [
    `bm dump -n ${bundleName} 2>/dev/null | tee ${f} >/dev/null`,
    `ma=$(grep -m1 -E '"mainAbility": "[^"]+"' ${f} | cut -d'"' -f4)`,
    `home=$(grep -c -E 'action.system.home|ohos.want.action.home' ${f})`,
    `sys=$(grep -m1 '"isSystemApp"' ${f} | cut -d: -f2)`,
    `ver=$(grep -m1 -E '"versionName": "[^"]+"' ${f} | cut -d'"' -f4)`,
    `printf '%s|%s|%s|%s\\n' "$ma" "$home" "$sys" "$ver"`,
    `rm -f ${f}`
  ].join('; ')
}

export function parseMetaOutput(output: string): RawAppMeta {
  const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const line = [...lines].reverse().find((candidate) => candidate.split('|').length >= 4)
  if (!line) return { mainAbility: '', homeCount: 0, system: false, versionName: '' }
  const [mainAbility = '', home = '', system = '', versionName = ''] = line.split('|')
  const homeCount = Number.parseInt(home, 10)
  return {
    mainAbility: isSafeAbilityName(mainAbility) ? mainAbility : '',
    homeCount: Number.isFinite(homeCount) && homeCount > 0 ? homeCount : 0,
    system: /true/i.test(system),
    versionName: versionName.trim().slice(0, 80)
  }
}

function cacheFileName(serial: string): string {
  return `apps-${createHash('sha1').update(serial).digest('hex').slice(0, 12)}.json`
}

function sortApps(apps: AppEntry[]): AppEntry[] {
  return [...apps].sort((a, b) => a.label.localeCompare(b.label, 'zh-Hans-CN') || a.bundleName.localeCompare(b.bundleName))
}

export class AppsService {
  private memory = new Map<string, AppsResult>()
  private inflight = new Map<string, Promise<AppsResult>>()

  constructor(
    private readonly hdc: HdcClient,
    private readonly cacheDir: string,
    private readonly emitProgress: (progress: AppsScanProgress) => void,
    private readonly onScanned: (summary: string, level: 'info' | 'warn') => void
  ) {}

  private cachePath(serial: string): string {
    return join(this.cacheDir, cacheFileName(serial))
  }

  private readCache(serial: string): CacheFile | null {
    try {
      const raw = readFileSync(this.cachePath(serial), 'utf8')
      const data = JSON.parse(raw) as CacheFile
      if (
        data &&
        data.version === CACHE_VERSION &&
        data.serial === serial &&
        typeof data.scannedAt === 'number' &&
        typeof data.totalLabels === 'number' &&
        Array.isArray(data.apps)
      ) {
        return data
      }
    } catch {
      // 缓存不存在或损坏时重新扫描
    }
    return null
  }

  private writeCache(data: CacheFile): void {
    try {
      mkdirSync(this.cacheDir, { recursive: true })
      const file = this.cachePath(data.serial)
      const temp = `${file}.${process.pid}.tmp`
      writeFileSync(temp, JSON.stringify(data, null, 2), 'utf8')
      renameSync(temp, file)
    } catch {
      // 缓存写入失败不影响功能
    }
  }

  async getApps(serial: string, force = false): Promise<AppsResult> {
    if (!force) {
      const cached = this.memory.get(serial)
      if (cached) return cached
    }
    const running = this.inflight.get(serial)
    if (running) return running
    const job = this.scan(serial, force)
      .then((result) => {
        this.memory.set(serial, result)
        return result
      })
      .finally(() => {
        this.inflight.delete(serial)
      })
    this.inflight.set(serial, job)
    return job
  }

  prefetch(serial: string): void {
    void this.getApps(serial, false).catch(() => {
      // 后台预取失败不打扰用户，进入页面时会再次请求并显示错误
    })
  }

  /** 应用增删后调用：清掉内存与磁盘缓存，并可选触发后台预取。 */
  invalidate(serial: string, prefetch = false): void {
    this.memory.delete(serial)
    try {
      const file = this.cachePath(serial)
      if (existsSync(file)) unlinkSync(file)
    } catch {
      // 忽略
    }
    if (prefetch) this.prefetch(serial)
  }

  private async scan(serial: string, force: boolean): Promise<AppsResult> {
    const started = Date.now()
    const bin = this.hdc.resolve()
    if (!bin) throw new Error('没有找到 HDC 工具，请先在“设置”里检查 HDC 路径。')

    this.emitProgress({ serial, phase: 'labels', done: 0, total: 0 })
    const labelOutput = await this.hdc.shell(serial, 'bm dump -a -l', { timeoutMs: 30000, maxBuffer: 8 * 1024 * 1024 })
    const labels = parseLabelList(labelOutput)
    if (labels.length === 0) {
      throw new Error('没有读取到已安装应用。请确认手机已解锁并保持 USB 调试连接，然后重试。')
    }
    const labelHash = createHash('sha1').update(JSON.stringify(labels)).digest('hex').slice(0, 20)

    if (!force) {
      const disk = this.readCache(serial)
      if (
        disk &&
        disk.labelHash === labelHash &&
        Date.now() - disk.scannedAt < CACHE_TTL_MS &&
        disk.apps.length > 0
      ) {
        return {
          serial,
          apps: sortApps(disk.apps),
          scannedAt: disk.scannedAt,
          fromCache: true,
          totalLabels: disk.totalLabels,
          durationMs: 0
        }
      }
    }

    const metas: Array<RawAppMeta | null> = new Array(labels.length).fill(null)
    let cursor = 0
    let done = 0
    let failed = 0
    const emitDetails = (): void => {
      this.emitProgress({ serial, phase: 'details', done, total: labels.length })
    }
    this.emitProgress({ serial, phase: 'details', done: 0, total: labels.length })

    const worker = async (): Promise<void> => {
      while (true) {
        const index = cursor++
        if (index >= labels.length) return
        const bundleName = labels[index].bundleName
        if (!isSafeBundleName(bundleName)) {
          failed++
        } else {
          try {
            const output = await this.hdc.shell(serial, buildMetaCommand(bundleName, index), {
              timeoutMs: 30000,
              maxBuffer: 2 * 1024 * 1024
            })
            metas[index] = parseMetaOutput(output)
          } catch {
            failed++
          }
        }
        done++
        if (done === labels.length || done % 2 === 0) emitDetails()
      }
    }

    await Promise.all(Array.from({ length: Math.min(SCAN_CONCURRENCY, labels.length) }, () => worker()))

    const apps: AppEntry[] = []
    for (let i = 0; i < labels.length; i++) {
      const meta = metas[i]
      if (!meta || meta.homeCount <= 0) continue
      apps.push({
        bundleName: labels[i].bundleName,
        label: labels[i].label,
        system: meta.system,
        versionName: meta.versionName,
        mainAbility: meta.mainAbility,
        homeCount: meta.homeCount
      })
    }
    if (apps.length === 0 && failed === labels.length) {
      throw new Error('读取应用信息失败，请检查手机连接后重试。')
    }
    const scannedAt = Date.now()
    const sorted = sortApps(apps)
    this.writeCache({
      version: CACHE_VERSION,
      serial,
      labelHash,
      scannedAt,
      totalLabels: labels.length,
      apps: sorted
    })
    this.emitProgress({ serial, phase: 'details', done: labels.length, total: labels.length })
    const third = sorted.filter((app) => !app.system).length
    if (failed > 0) {
      this.onScanned(`应用读取完成（${failed} 个读取失败）：可启动 ${sorted.length} 个，第三方 ${third} 个。`, 'warn')
    } else {
      this.onScanned(`应用列表已更新：可启动 ${sorted.length} 个，第三方 ${third} 个。`, 'info')
    }
    return {
      serial,
      apps: sorted,
      scannedAt,
      fromCache: false,
      totalLabels: labels.length,
      durationMs: scannedAt - started
    }
  }
}
