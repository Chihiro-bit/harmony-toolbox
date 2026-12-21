import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { Device as UitestDevice } from 'uitest-sdk'
import type { CastClient as UitestCastClient, H264Chunk as UitestH264Chunk } from 'uitest-sdk/cast'
import {
  STREAM_QUALITY_PRESETS,
  type StreamFormat,
  type StreamFrame,
  type StreamQuality,
  type StreamStartInfo,
  type StreamTouchAction,
  type StreamTransport
} from '@shared/types'
import {
  NAL_IDR,
  avcC,
  codecString,
  nalType,
  parameterSets,
  splitNalUnits,
  toAvcc
} from './avc'
import type { HdcClient } from './hdc'

const WS_EXTENSION = 'libscrcpy_server_unix_7.0-20260930.z.so'
const WS_PORT = 5013
const GRPC_SOCKET = 'harmony_toolbox_grpc'
const IDR_RETRY_MS = 650

interface StreamSession {
  serial: string
  device: UitestDevice
  cast: UitestCastClient
  info: StreamStartInfo
  stopping: boolean
  pumpStarted: boolean
  codec: string | null
  description: Buffer | null
  gotPicture: boolean
  idrTimer: NodeJS.Timeout | null
  touching: boolean
  lastX: number
  lastY: number
  pump?: Promise<void>
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message.replace(/^Error:\s*/, '').trim()
  return String(error)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isH264Chunk(chunk: UitestH264Chunk | { data: Buffer; pts: number }): chunk is UitestH264Chunk {
  return 'isKeyFrame' in chunk
}

/**
 * High-frame-rate screen streaming on top of uitest's casting extensions.
 *
 * The device-side extension encodes the screen to H.264; this class turns the
 * Annex-B chunks into AVCC for WebCodecs and forwards them to the renderer.
 * Pointer input uses the uitest agent channel, so touch RPCs take a few ms
 * instead of spawning a shell command for every move.
 *
 * The renderer receives explicit `ws` → `grpc` attempts. If both transports
 * fail, starting throws and the page switches to slow snapshot mode, telling
 * the user which mode is actually running.
 */
export class StreamService {
  private active: StreamSession | null = null
  private queue: Promise<void> = Promise.resolve()
  private sequence = 0

  constructor(
    private readonly hdc: HdcClient,
    private readonly emit: (channel: string, payload: unknown) => void,
    private readonly logWarn: (text: string) => void
  ) {}

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.catch(() => {}).then(work)
    this.queue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  start(serial: string, quality: StreamQuality): Promise<StreamStartInfo> {
    return this.enqueue(() => this.startInternal(serial, quality))
  }

  begin(sessionId: number): Promise<void> {
    const session = this.active
    if (!session || session.info.sessionId !== sessionId) {
      return Promise.reject(new Error('高清投屏会话不存在或已结束，请重试。'))
    }
    if (!session.pumpStarted) {
      session.pumpStarted = true
      // Give the invoke reply a moment to land before the first format/frame events.
      setTimeout(() => {
        if (this.active === session && !session.stopping) {
          session.pump = this.pump(session)
        }
      }, 15)
    }
    return Promise.resolve()
  }

  stop(): Promise<void> {
    return this.enqueue(() => this.stopInternal())
  }

  requestIdr(): Promise<void> {
    const session = this.active
    if (!session || session.stopping) return Promise.resolve()
    return session.cast.requestIDRFrame().catch(() => {})
  }

  async touch(action: StreamTouchAction, nx: number, ny: number): Promise<void> {
    const session = this.active
    if (!session || session.stopping) throw new Error('高清投屏尚未连接，请稍后重试。')
    const width = session.info.displayWidth
    const height = session.info.displayHeight
    const x = Math.max(0, Math.min(width - 1, Math.round(nx * (width - 1))))
    const y = Math.max(0, Math.min(height - 1, Math.round(ny * (height - 1))))
    if (action === 'down') {
      session.touching = true
      session.lastX = x
      session.lastY = y
      await session.device.agent.touchDown(x, y)
    } else if (action === 'move') {
      if (!session.touching) return
      session.lastX = x
      session.lastY = y
      await session.device.agent.touchMove(x, y)
    } else {
      if (!session.touching) return
      session.touching = false
      await session.device.agent.touchUp(x, y)
    }
  }

  private resolveExtensionDir(): string {
    const candidates: string[] = []
    if (app.isPackaged) candidates.push(join(process.resourcesPath, 'uitest'))
    try {
      candidates.push(join(app.getAppPath(), 'resources', 'uitest'))
    } catch {
      // app 尚未 ready 时忽略
    }
    candidates.push(join(process.cwd(), 'resources', 'uitest'))
    for (const dir of candidates) {
      if (existsSync(join(dir, 'arm64', 'agent.so'))) return dir
    }
    return candidates[0]
  }

  /** Remove daemons left by an earlier crash so a stale socket can't eat our first session. */
  private async killStaleDaemons(serial: string, markers: string[]): Promise<void> {
    try {
      const output = await this.hdc.shell(serial, 'ps -ef', { timeoutMs: 8000 })
      const pids = new Set<string>()
      for (const line of output.split(/\r?\n/)) {
        if (!line.includes('uitest')) continue
        if (!markers.every((marker) => line.includes(marker))) continue
        const cols = line.trim().split(/\s+/)
        if (cols[1] && /^\d+$/.test(cols[1])) pids.add(cols[1])
      }
      if (pids.size === 0) return
      await this.hdc.shell(serial, `kill -9 ${[...pids].join(' ')}`, { timeoutMs: 6000 }).catch(() => {})
      await delay(200)
    } catch {
      // 清理失败时继续尝试正常启动
    }
  }

  private async startInternal(serial: string, quality: StreamQuality): Promise<StreamStartInfo> {
    if (!serial) throw new Error('未连接鸿蒙手机。')
    if (this.active) await this.stopInternal()
    const preset = STREAM_QUALITY_PRESETS[quality]
    if (!preset) throw new Error('未知的投屏画质选项。')
    const hdcPath = this.hdc.resolve()
    if (!hdcPath) throw new Error('没有找到 HDC 工具，请在“设置”里检查 HDC 路径。')
    const extensionDir = this.resolveExtensionDir()
    if (!existsSync(join(extensionDir, 'arm64', 'agent.so'))) {
      throw new Error('缺少投屏扩展文件（resources/uitest），请重新安装工具箱。')
    }
    const wsExtension = join(extensionDir, 'arm64', WS_EXTENSION)

    let sdk: typeof import('uitest-sdk')
    let castModule: typeof import('uitest-sdk/cast')
    try {
      sdk = await import('uitest-sdk')
      castModule = await import('uitest-sdk/cast')
    } catch (error) {
      throw new Error(`加载高清投屏组件失败：${errorText(error)}`)
    }

    await this.killStaleDaemons(serial, [WS_EXTENSION, `-p ${WS_PORT}`])
    await this.killStaleDaemons(serial, ['libscreen_casting.z.so', GRPC_SOCKET])

    let device: UitestDevice
    try {
      device = await sdk.Device.connect({
        hdcPath,
        deviceId: serial,
        extensionDir,
        ownDaemon: true,
        autoRestart: true,
        retryOnBusy: true,
        requestTimeoutMs: 15000
      })
    } catch (error) {
      throw new Error(errorText(error))
    }

    let cast: UitestCastClient | null = null
    let transport: StreamTransport = 'ws'
    let wsError: string | null = null
    try {
      if (existsSync(wsExtension)) {
        try {
          cast = await castModule.createCast(device, {
            mode: 'stream',
            transport: 'ws',
            wsExtension,
            port: WS_PORT,
            frameRate: preset.frameRate,
            scale: preset.scale,
            bitRate: preset.bitRate,
            iFrameInterval: preset.iFrameInterval
          })
        } catch (error) {
          wsError = errorText(error)
        }
      } else {
        wsError = '未找到 7.0 WebSocket 投屏扩展'
      }
      if (!cast) {
        try {
          await this.killStaleDaemons(serial, ['libscreen_casting.z.so', GRPC_SOCKET])
          cast = await castModule.createCast(device, {
            mode: 'stream',
            transport: 'grpc',
            socketName: GRPC_SOCKET,
            frameRate: preset.frameRate,
            scale: preset.scale,
            bitRate: preset.bitRate,
            iFrameInterval: preset.iFrameInterval
          })
          transport = 'grpc'
        } catch (error) {
          const grpcError = errorText(error)
          throw new Error(`HD 投屏通道不可用（WS：${wsError || '不可用'}；gRPC：${grpcError}）`)
        }
      }

      const size = await device.agent.getDisplaySize()
      if (!size || size.width <= 0 || size.height <= 0) throw new Error('没有读取到手机屏幕尺寸。')
      const info: StreamStartInfo = {
        sessionId: ++this.sequence,
        quality,
        transport,
        frameRate: preset.frameRate,
        scale: preset.scale,
        bitRate: preset.bitRate,
        displayWidth: size.width,
        displayHeight: size.height
      }
      const session: StreamSession = {
        serial,
        device,
        cast,
        info,
        stopping: false,
        pumpStarted: false,
        codec: null,
        description: null,
        gotPicture: false,
        idrTimer: null,
        touching: false,
        lastX: 0,
        lastY: 0
      }
      this.active = session
      return info
    } catch (error) {
      if (cast) await cast.dispose().catch(() => {})
      await device.dispose().catch(() => {})
      throw error instanceof Error ? error : new Error(errorText(error))
    }
  }

  private clearIdrTimer(session: StreamSession): void {
    if (session.idrTimer) {
      clearInterval(session.idrTimer)
      session.idrTimer = null
    }
  }

  private startIdrKick(session: StreamSession): void {
    if (session.stopping) return
    void session.cast.requestIDRFrame().catch(() => {})
    if (session.idrTimer) return
    session.idrTimer = setInterval(() => {
      if (session.stopping || session.gotPicture) {
        this.clearIdrTimer(session)
        return
      }
      void session.cast.requestIDRFrame().catch(() => {})
    }, IDR_RETRY_MS)
  }

  private async pump(session: StreamSession): Promise<void> {
    let endedMessage: string | null = null
    let firstChunk = true
    try {
      for await (const raw of session.cast.stream()) {
        if (session.stopping) break
        if (firstChunk) {
          firstChunk = false
          this.startIdrKick(session)
        }
        if (!isH264Chunk(raw) || !raw.data || raw.data.length === 0) continue
        const units = splitNalUnits(raw.data)
        if (units.length === 0) continue

        const sets = parameterSets(units)
        if (sets) {
          let codec: string | null = null
          let description: Buffer | null = null
          try {
            codec = codecString(sets.sps)
            description = avcC(sets.sps, sets.pps)
          } catch {
            codec = null
            description = null
          }
          if (codec && description && (session.codec !== codec || !session.description?.equals(description))) {
            session.codec = codec
            session.description = description
            const payload: StreamFormat = {
              sessionId: session.info.sessionId,
              codec,
              description: new Uint8Array(description)
            }
            this.emit('stream:format', payload)
          }
        }

        const idr = units.some((unit) => unit.length > 0 && nalType(unit) === NAL_IDR)
        const hasSlice = units.some((unit) => {
          if (unit.length === 0) return false
          const type = nalType(unit)
          return type === NAL_IDR || type === 1
        })
        if (!session.codec || !session.description || !hasSlice) continue
        const avcc = toAvcc(units)
        const framePayload: StreamFrame = {
          sessionId: session.info.sessionId,
          key: idr,
          pts: raw.pts >>> 0,
          data: new Uint8Array(avcc)
        }
        session.gotPicture = true
        this.clearIdrTimer(session)
        this.emit('stream:frame', framePayload)
      }
      if (!session.stopping) endedMessage = '投屏流已结束'
    } catch (error) {
      if (!session.stopping) endedMessage = errorText(error) || '投屏连接中断'
    }

    this.clearIdrTimer(session)
    if (!session.stopping) {
      const message = endedMessage || '投屏已结束'
      this.emit('stream:ended', { sessionId: session.info.sessionId, message })
      this.logWarn(`高清投屏已断开：${message}`)
      // Dispose through stopInternal() once the renderer falls back or retries;
      // the serialized queue then guarantees the next start cannot race this cleanup.
    }
  }

  private async disposeSession(session: StreamSession): Promise<void> {
    session.stopping = true
    this.clearIdrTimer(session)
    if (session.touching) {
      session.touching = false
      await session.device.agent.touchUp(session.lastX, session.lastY).catch(() => {})
    }
    await session.cast.dispose().catch(() => {})
    await session.device.dispose().catch(() => {})
  }

  private async stopInternal(): Promise<void> {
    const session = this.active
    if (!session) return
    this.active = null
    await this.disposeSession(session)
  }
}
