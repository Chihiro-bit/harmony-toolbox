// 生成 512x512 应用图标（无第三方依赖）：4x 超采样后缩放，使用 zlib 手写 PNG。
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const outFile = resolve(here, '..', 'build', 'icon.png')
const SIZE = 512
const SS = 4
const N = SIZE * SS

const buf = new Float32Array(N * N * 4)

function mix(a, b, t) {
  return a + (b - a) * t
}
function clamp01(v) {
  return Math.max(0, Math.min(1, v))
}
function smooth(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

function rrectSdf(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r)
  const qy = Math.abs(py - cy) - (hh - r)
  const ax = Math.max(qx, 0)
  const ay = Math.max(qy, 0)
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r
}

function segDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax
  const vy = by - ay
  const wx = px - ax
  const wy = py - ay
  const t = clamp01((wx * vx + wy * vy) / (vx * vx + vy * vy))
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t))
}

function over(x, y, coverage, r, g, b, a = 1) {
  if (coverage <= 0) return
  const i = (y * N + x) * 4
  const sa = coverage * a
  const da = buf[i + 3]
  const oa = sa + da * (1 - sa)
  if (oa <= 0) return
  buf[i] = (r * sa + buf[i] * da * (1 - sa)) / oa
  buf[i + 1] = (g * sa + buf[i + 1] * da * (1 - sa)) / oa
  buf[i + 2] = (b * sa + buf[i + 2] * da * (1 - sa)) / oa
  buf[i + 3] = oa
}

// 512 坐标空间内的设计
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    const px = ((x + 0.5) / N) * SIZE
    const py = ((y + 0.5) / N) * SIZE
    const aa = (SIZE / N) * 0.9

    // 圆角方形底板：蓝 → 青绿 对角渐变
    const bg = rrectSdf(px, py, 256, 256, 224, 224, 112)
    const bgA = 1 - smooth(-aa, aa, bg)
    if (bgA > 0) {
      const t = clamp01((px + py) / 1024)
      const rr = mix(47, 13, t) / 255
      const gg = mix(109, 148, t) / 255
      const bb = mix(246, 136, t) / 255
      const highlight = Math.max(0, 1 - Math.hypot(px - 150, py - 110) / 360) * 0.16
      over(x, y, bgA, clamp01(rr + highlight), clamp01(gg + highlight), clamp01(bb + highlight))
    }

    // 手机外轮廓
    const phone = rrectSdf(px, py, 256, 256, 82, 166, 46)
    const phoneLine = 1 - smooth(-aa, aa, Math.abs(phone) - 15)
    over(x, y, phoneLine * bgA, 1, 1, 1, 0.98)

    // 听筒小横条
    const speaker = rrectSdf(px, py, 256, 127, 23, 5.5, 5.5)
    over(x, y, (1 - smooth(-aa, aa, speaker)) * bgA, 1, 1, 1, 0.9)

    // 屏幕中央的心跳折线
    const pts = [
      [193, 271],
      [226, 271],
      [244, 236],
      [264, 312],
      [282, 254],
      [296, 271],
      [319, 271]
    ]
    let dist = Infinity
    for (let i = 0; i < pts.length - 1; i++) {
      dist = Math.min(dist, segDist(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]))
    }
    const pulse = 1 - smooth(-aa, aa, dist - 7.5)
    over(x, y, pulse * bgA, 1, 1, 1, 0.96)

    // 底部手势条
    const home = rrectSdf(px, py, 256, 383, 22, 5, 5)
    over(x, y, (1 - smooth(-aa, aa, home)) * bgA, 1, 1, 1, 0.62)
  }
}

// 盒式降采样到 512
function downsample() {
  const out = Buffer.alloc(SIZE * SIZE * 4)
  const factor = SS * SS
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          const i = ((y * SS + dy) * N + (x * SS + dx)) * 4
          const pa = buf[i + 3]
          r += buf[i] * pa
          g += buf[i + 1] * pa
          b += buf[i + 2] * pa
          a += pa
        }
      }
      const o = (y * SIZE + x) * 4
      if (a > 0) {
        out[o] = Math.round((r / a) * 255)
        out[o + 1] = Math.round((g / a) * 255)
        out[o + 2] = Math.round((b / a) * 255)
        out[o + 3] = Math.round((a / factor) * 255)
      }
    }
  }
  return out
}

const crcTable = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  crcTable[n] = c >>> 0
}
function crc32(bytes) {
  let c = 0xffffffff
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

const pixels = downsample()
const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE)
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0
  pixels.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4)
}
const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(SIZE, 0)
ihdr.writeUInt32BE(SIZE, 4)
ihdr[8] = 8
ihdr[9] = 6
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
])
mkdirSync(dirname(outFile), { recursive: true })
writeFileSync(outFile, png)
console.log(`icon written: ${outFile} (${png.length} bytes)`)
