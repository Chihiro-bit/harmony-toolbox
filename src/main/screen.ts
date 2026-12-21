import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { HdcClient } from './hdc'

let frameSeq = 0

/** 从 HDC 输出中提取一句适合展示给用户的错误信息。 */
export function usefulError(output: string, fallback: string): string {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const hit =
    lines.find((line) => /(error|fail|failed|denied|not found|invalid|timeout|错误|失败|超时)/i.test(line)) ?? lines[0]
  return (hit || fallback).replace(/^error:\s*/i, '').slice(0, 500)
}

export function parseJpegSize(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null
  let offset = 2
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset++
      continue
    }
    const marker = buffer[offset + 1]
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      offset += 2
      continue
    }
    const length = buffer.readUInt16BE(offset + 2)
    if (length < 2) return null
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isSof) {
      if (offset + 9 > buffer.length) return null
      const height = buffer.readUInt16BE(offset + 5)
      const width = buffer.readUInt16BE(offset + 7)
      return width > 0 && height > 0 ? { width, height } : null
    }
    offset += 2 + length
  }
  return null
}

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/**
 * 使用 snapshot_display 抓一帧 JPEG 并取回电脑。
 * 只有设备端明确返回成功且本地收到的 JPEG 合法时才返回，避免把旧文件当成新画面。
 */
export async function captureFrameBuffer(
  hdc: HdcClient,
  serial: string,
  workDir: string,
  timeoutMs = 20000
): Promise<{ buffer: Buffer; width: number; height: number }> {
  const key = createHash('sha1').update(serial).digest('hex').slice(0, 10)
  // snapshot_display 只接受 .jpeg 后缀
  const remote = `/data/local/tmp/.htbox_frame_${key}.jpeg`
  const output = await hdc.shell(serial, `snapshot_display -f ${remote}`, { timeoutMs: 15000, maxBuffer: 1024 * 1024 })
  const dims = /width:\s*(\d+),\s*height:\s*(\d+)/i.exec(output)
  if (!/success/i.test(output) || !dims) {
    throw new Error(usefulError(output, '抓取屏幕失败，请确认手机屏幕处于点亮状态后重试。'))
  }
  mkdirSync(workDir, { recursive: true })
  const local = join(workDir, `frame-${Date.now()}-${frameSeq++}.jpg`)
  try {
    await hdc.fileRecv(serial, remote, local, timeoutMs)
    const buffer = await readFile(local)
    if (buffer.length < 512 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
      throw new Error('收到的屏幕画面无效，请重试。')
    }
    let width = Number(dims[1])
    let height = Number(dims[2])
    if (!width || !height) {
      const size = parseJpegSize(buffer)
      width = size?.width ?? 1
      height = size?.height ?? 1
    }
    return { buffer, width, height }
  } finally {
    await unlink(local).catch(() => {})
  }
}
