import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type {
  StreamFormat,
  StreamFrame,
  StreamQuality,
  StreamStartInfo
} from '@shared/types'
import { errText } from './lib'

export type HdPhase = 'idle' | 'starting' | 'live' | 'failed'

export interface HdCastHandle {
  phase: HdPhase
  failureReason: string | null
  info: StreamStartInfo | null
  fps: number
  videoSize: { width: number; height: number } | null
  retry: () => void
}

interface UseHdCastOptions {
  enabled: boolean
  serial: string | null
  quality: StreamQuality
  canvasRef: RefObject<HTMLCanvasElement | null>
}

function asBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (Array.isArray(value)) return Uint8Array.from(value as number[])
  throw new Error('投屏数据格式无效。')
}

function decoderErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  const text = errText(error)
  return text.length > 220 ? `${text.slice(0, 220)}…` : text
}

/**
 * Drives the H.264 casting session and decodes it with WebCodecs.
 *
 * The hook owns the whole "HD first" attempt: it starts the native extension,
 * configures VideoDecoder from the stream's SPS/PPS, draws decoded frames to
 * the supplied canvas, and reports `failed` with a reason when HD is not
 * available so the page can switch to snapshot capture.
 */
export function useHdCast({ enabled, serial, quality, canvasRef }: UseHdCastOptions): HdCastHandle {
  const [phase, setPhase] = useState<HdPhase>('idle')
  const [failureReason, setFailureReason] = useState<string | null>(null)
  const [info, setInfo] = useState<StreamStartInfo | null>(null)
  const [fps, setFps] = useState(0)
  const [videoSize, setVideoSize] = useState<{ width: number; height: number } | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)
  const requestIdrAtRef = useRef(0)

  const retry = useCallback((): void => {
    setPhase('starting')
    setFailureReason(null)
    setInfo(null)
    setFps(0)
    setVideoSize(null)
    setRetryNonce((value) => value + 1)
  }, [])

  useEffect(() => {
    if (!enabled || !serial) {
      setPhase('idle')
      setFailureReason(null)
      setInfo(null)
      setFps(0)
      setVideoSize(null)
      return
    }

    let cancelled = false
    let failed = false
    let sessionId = 0
    let decoder: VideoDecoder | null = null
    let generation = 0
    let format: StreamFormat | null = null
    let needKey = true
    let dropping = false
    let recoveries = 0
    let timestamp = 0
    let frameIntervalUs = 33333
    let watchdog: number | undefined
    let fpsFrames = 0
    let fpsWindowStart = 0
    let firstDelivered = false
    let firstSize: { width: number; height: number } | null = null
    let lastSizeKey = ''
    let lastIdrAt = 0
    let localShutdown = false

    setPhase('starting')
    setFailureReason(null)
    setInfo(null)
    setFps(0)
    setVideoSize(null)

    const clearWatchdog = (): void => {
      if (watchdog !== undefined) {
        window.clearTimeout(watchdog)
        watchdog = undefined
      }
    }

    const closeDecoder = (): void => {
      generation++
      if (decoder) {
        const old = decoder
        decoder = null
        try {
          if (old.state !== 'closed') old.close()
        } catch {
          // 解码器可能已经因错误而关闭
        }
      }
      needKey = true
      dropping = false
    }

    const fail = (reason: string): void => {
      if (cancelled || failed) return
      failed = true
      clearWatchdog()
      sessionId = 0
      closeDecoder()
      setPhase('failed')
      setFailureReason(reason)
      setInfo(null)
      setFps(0)
      setVideoSize(null)
      void window.toolbox.streamStop().catch(() => {})
    }

    const requestIdr = (force = false): void => {
      if (cancelled) return
      const now = performance.now()
      if (!force && now - lastIdrAt < 180) return
      lastIdrAt = now
      requestIdrAtRef.current = now
      void window.toolbox.streamRequestIdr().catch(() => {})
    }

    const makeDecoder = (nextFormat: StreamFormat, preferSoftware: boolean): void => {
      closeDecoder()
      const gen = generation
      const next = new VideoDecoder({
        output: (frame) => {
          if (cancelled || gen !== generation) {
            frame.close()
            return
          }
          drawFrame(frame)
        },
        error: (error) => {
          if (cancelled || gen !== generation) return
          handleDecoderError(error)
        }
      })
      const config: VideoDecoderConfig = {
        codec: nextFormat.codec,
        description: new Uint8Array(asBytes(nextFormat.description)),
        optimizeForLatency: true
      }
      if (preferSoftware) config.hardwareAcceleration = 'prefer-software'
      try {
        next.configure(config)
      } catch (error) {
        try {
          next.close()
        } catch {
          // 忽略关闭错误
        }
        throw error
      }
      decoder = next
      needKey = true
      dropping = false
    }

    const configureFormat = (nextFormat: StreamFormat): void => {
      format = nextFormat
      recoveries = 0
      try {
        makeDecoder(nextFormat, false)
      } catch (hardwareError) {
        try {
          makeDecoder(nextFormat, true)
        } catch (softwareError) {
          fail(
            `浏览器无法初始化 H.264 解码器（${nextFormat.codec}）：${decoderErrorMessage(softwareError) || decoderErrorMessage(hardwareError)}`
          )
          return
        }
      }
      requestIdr(true)
    }

    const handleDecoderError = (error: unknown): void => {
      recoveries++
      if (recoveries > 4 || !format) {
        fail(`视频解码失败：${decoderErrorMessage(error)}`)
        return
      }
      try {
        makeDecoder(format, false)
      } catch {
        try {
          makeDecoder(format, true)
        } catch (softwareError) {
          fail(`视频解码失败：${decoderErrorMessage(softwareError)}`)
          return
        }
      }
      requestIdr(true)
    }

    const drawFrame = (frame: VideoFrame): void => {
      const now = performance.now()
      const width = frame.displayWidth
      const height = frame.displayHeight
      const canvas = canvasRef.current
      if (canvas) {
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width
          canvas.height = height
        }
        const context = canvas.getContext('2d', { alpha: false, desynchronized: true })
        if (context) context.drawImage(frame, 0, 0, width, height)
      }
      frame.close()

      recoveries = 0
      if (!firstDelivered) {
        firstDelivered = true
        clearWatchdog()
        fpsWindowStart = now
        fpsFrames = 0
        lastSizeKey = `${width}x${height}`
        firstSize = { width, height }
        setVideoSize(firstSize)
        setPhase('live')
      } else {
        const sizeKey = `${width}x${height}`
        if (sizeKey !== lastSizeKey) {
          lastSizeKey = sizeKey
          setVideoSize({ width, height })
        }
      }
      fpsFrames++
      const elapsed = now - fpsWindowStart
      if (elapsed >= 500) {
        setFps(Math.round((fpsFrames * 1000) / elapsed))
        fpsWindowStart = now
        fpsFrames = 0
      }
    }

    const handleChunk = (payload: StreamFrame): void => {
      if (payload.sessionId !== sessionId || failed) return
      if (!decoder || decoder.state !== 'configured') return
      if (needKey && !payload.key) return
      if (payload.key) needKey = false
      if (decoder.decodeQueueSize > 6) {
        if (!dropping) {
          dropping = true
          needKey = true
          requestIdr(true)
        }
        return
      }
      if (dropping) {
        if (!payload.key) return
        dropping = false
      }
      timestamp += frameIntervalUs
      try {
        decoder.decode(
          new EncodedVideoChunk({
            type: payload.key ? 'key' : 'delta',
            timestamp,
            data: asBytes(payload.data)
          })
        )
      } catch (error) {
        handleDecoderError(error)
      }
    }

    const offFormat = window.toolbox.onStreamFormat((next) => {
      if (cancelled || next.sessionId !== sessionId || failed) return
      configureFormat(next)
    })
    const offFrame = window.toolbox.onStreamFrame((payload) => {
      handleChunk(payload)
    })
    const offEnded = window.toolbox.onStreamEnded((event) => {
      if (cancelled || failed || event.sessionId !== sessionId) return
      fail(event.message ? `高清投屏已断开：${event.message}` : '高清投屏已断开')
    })

    watchdog = window.setTimeout(() => {
      fail('高清投屏启动超时，请解锁手机并保持屏幕点亮后重试。')
    }, 15000)

    void (async () => {
      if (typeof VideoDecoder === 'undefined') {
        fail('当前环境不支持 WebCodecs H.264 解码。')
        return
      }
      try {
        const started = await window.toolbox.streamStart(quality)
        if (cancelled || failed) return
        sessionId = started.sessionId
        frameIntervalUs = Math.max(1, Math.round(1_000_000 / started.frameRate))
        setInfo(started)
        await window.toolbox.streamBegin(started.sessionId)
      } catch (error) {
        if (!cancelled) fail(errText(error))
      }
    })()

    return () => {
      if (localShutdown) return
      localShutdown = true
      cancelled = true
      clearWatchdog()
      sessionId = 0
      closeDecoder()
      offFormat()
      offFrame()
      offEnded()
      // Every effect cleanup goes through the serialized stop, including the
      // "still starting" case: a start that resolves later simply never begins.
      void window.toolbox.streamStop().catch(() => {})
    }
  }, [enabled, serial, quality, retryNonce, canvasRef])

  return { phase, failureReason, info, fps, videoSize, retry }
}
