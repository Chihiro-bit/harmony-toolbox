import { execFile } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { app } from 'electron'
import type { HdcTarget } from '@shared/types'
import { parseTargets } from './device'

export class HdcError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'HdcError'
  }
}

export interface RunOptions {
  serial?: string | null
  timeoutMs?: number
  maxBuffer?: number
}

export interface HdcRunResult {
  stdout: string
  stderr: string
  output: string
  exitCode: number
}

function normalize(value: string | Buffer | undefined | null): string {
  if (value == null) return ''
  return (typeof value === 'string' ? value : value.toString('utf8')).replace(/\r\n/g, '\n').replace(/^\uFEFF/, '').trimEnd()
}

function combine(stdout: string, stderr: string): string {
  if (stdout && stderr) return `${stdout}\n${stderr}`.trim()
  return (stdout || stderr).trim()
}

function scanSdkBase(base: string): string[] {
  const result: string[] = []
  const exe = process.platform === 'win32' ? 'hdc.exe' : 'hdc'
  const direct = join(base, 'toolchains', exe)
  if (existsSync(direct)) result.push(direct)
  try {
    const entries = readdirSync(base, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .reverse()
    for (const name of entries) {
      const candidate = join(base, name, 'toolchains', exe)
      if (existsSync(candidate)) result.push(candidate)
    }
  } catch {
    // 忽略不存在的 SDK 目录
  }
  return result
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * HDC 的薄封装。只通过 execFile 传入参数数组，不经过本机 shell。
 */
export class HdcClient {
  private override = ''
  private cached: { override: string; path: string | null } | null = null

  constructor(overridePath = '') {
    this.override = overridePath
  }

  setOverride(path: string): void {
    this.override = path.trim()
    this.cached = null
  }

  private bundledCandidates(): string[] {
    const exe = process.platform === 'win32' ? 'hdc.exe' : 'hdc'
    const candidates: string[] = []
    if (app.isPackaged) candidates.push(join(process.resourcesPath, 'bin', exe))
    try {
      candidates.push(join(app.getAppPath(), 'resources', 'bin', exe))
    } catch {
      // app 尚未 ready 时忽略
    }
    candidates.push(join(process.cwd(), 'resources', 'bin', exe))
    return candidates
  }

  private autoCandidates(): string[] {
    const exe = process.platform === 'win32' ? 'hdc.exe' : 'hdc'
    const candidates: string[] = []
    const envPath = process.env.HDC_PATH?.trim()
    if (envPath) candidates.push(envPath)

    const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    const sdkBases = [
      process.env.OHOS_SDK_HOME,
      process.env.DEVECO_SDK_HOME,
      process.env.HARMONY_SDK_HOME,
      join(localAppData, 'OpenHarmony', 'Sdk'),
      join(localAppData, 'Huawei', 'Sdk'),
      join(localAppData, 'Huawei', 'HarmonyOS', 'Sdk')
    ].filter((base): base is string => Boolean(base))
    for (const base of sdkBases) candidates.push(...scanSdkBase(base))

    candidates.push(
      'C:/Program Files/Huawei/DevEco Studio/sdk/default/openharmony/toolchains/hdc.exe',
      'C:/Program Files/Huawei/DevEco Studio/sdk/default/hms/toolchains/hdc.exe',
      'C:/Program Files/Huawei/DevEco Studio/tools/openharmony/sdk/default/openharmony/toolchains/hdc.exe'
    )

    for (const dir of (process.env.PATH || '').split(delimiter)) {
      if (dir) candidates.push(join(dir, exe))
    }
    return candidates
  }

  resolve(): string | null {
    if (this.cached && this.cached.override === this.override) return this.cached.path
    const candidates: string[] = []
    if (this.override) candidates.push(this.override)
    candidates.push(...this.bundledCandidates(), ...this.autoCandidates())
    let found: string | null = null
    for (const candidate of candidates) {
      if (candidate && isFile(candidate)) {
        found = candidate
        break
      }
    }
    this.cached = { override: this.override, path: found }
    return found
  }

  private runArgs(args: string[], options: RunOptions = {}): Promise<HdcRunResult> {
    const bin = this.resolve()
    if (!bin) {
      return Promise.reject(
        new HdcError('没有找到 HDC 工具。请确认已安装 OpenHarmony SDK 或 DevEco Studio，也可以在“设置”里手动选择 hdc.exe。')
      )
    }
    const fullArgs = options.serial ? ['-t', options.serial, ...args] : args
    const timeout = options.timeoutMs ?? 20000
    const maxBuffer = options.maxBuffer ?? 32 * 1024 * 1024
    return new Promise((resolve, reject) => {
      execFile(
        bin,
        fullArgs,
        { encoding: 'utf8', timeout, maxBuffer, windowsHide: true },
        (error, stdout, stderr) => {
          const out = normalize(stdout)
          const errOut = normalize(stderr)
          const code = (error as NodeJS.ErrnoException | null)?.code
          if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            reject(new HdcError('HDC 输出内容过大，已中止读取。'))
            return
          }
          if (error && (error as { killed?: boolean }).killed) {
            reject(new HdcError('HDC 命令执行超时，请检查手机连接后重试。'))
            return
          }
          // HDC 的不少子命令失败时退出码仍为 0，所以保留输出交给调用方判断。
          if (error && !out && !errOut) {
            if (code === 'ENOENT') {
              reject(new HdcError('HDC 工具不存在或无法执行，请在“设置”中重新选择 hdc.exe。'))
            } else {
              reject(new HdcError(error.message || 'HDC 命令执行失败。'))
            }
            return
          }
          resolve({
            stdout: out,
            stderr: errOut,
            output: combine(out, errOut),
            exitCode: typeof code === 'number' ? code : 0
          })
        }
      )
    })
  }

  async run(args: string[], options: RunOptions = {}): Promise<HdcRunResult> {
    return this.runArgs(args, options)
  }

  /** 在设备上执行命令，返回合并后的输出（已去除首尾空白）。 */
  async shell(serial: string, command: string, options: Omit<RunOptions, 'serial'> = {}): Promise<string> {
    const result = await this.runArgs(['shell', command], { ...options, serial })
    return result.output.trim()
  }

  async listTargets(): Promise<HdcTarget[]> {
    const result = await this.runArgs(['list', 'targets', '-v'], { timeoutMs: 8000 })
    return parseTargets(result.output)
  }

  async fileRecv(serial: string, remote: string, local: string, timeoutMs = 30000): Promise<string> {
    const result = await this.runArgs(['file', 'recv', '-a', remote, local], {
      serial,
      timeoutMs,
      maxBuffer: 4 * 1024 * 1024
    })
    return result.output
  }

  async install(serial: string, localPath: string): Promise<HdcRunResult> {
    return this.runArgs(['install', '-r', localPath], {
      serial,
      timeoutMs: 180000,
      maxBuffer: 8 * 1024 * 1024
    })
  }

  async targetBoot(serial: string): Promise<HdcRunResult> {
    return this.runArgs(['target', 'boot'], { serial, timeoutMs: 15000 })
  }
}
