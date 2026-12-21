/**
 * Annex-B → AVCC helpers for WebCodecs.
 *
 * The casting extensions emit Annex-B; the renderer's VideoDecoder expects
 * length-prefixed samples plus an AVCDecoderConfigurationRecord. Adapted from
 * uitest-sdk's MIT-licensed viewer/avc.ts (see THIRD_PARTY_NOTICES.md).
 */

export const NAL_IDR = 5
export const NAL_SPS = 7
export const NAL_PPS = 8

/** Split an Annex-B buffer into NAL units (start codes removed). */
export function splitNalUnits(annexB: Buffer): Buffer[] {
  const starts: number[] = []
  const headerEnds: number[] = []
  for (let i = 0; i + 3 <= annexB.length; i++) {
    if (annexB[i] !== 0 || annexB[i + 1] !== 0) continue
    if (annexB[i + 2] === 1) {
      starts.push(i)
      headerEnds.push(i + 3)
      i += 2
    } else if (annexB[i + 2] === 0 && i + 4 <= annexB.length && annexB[i + 3] === 1) {
      starts.push(i)
      headerEnds.push(i + 4)
      i += 3
    }
  }
  if (starts.length === 0) return []
  const units: Buffer[] = []
  for (let k = 0; k < starts.length; k++) {
    const from = headerEnds[k]
    const to = k + 1 < starts.length ? starts[k + 1] : annexB.length
    if (to > from) units.push(annexB.subarray(from, to))
  }
  return units
}

export function nalType(unit: Buffer): number {
  if (unit.length === 0) throw new Error('empty NAL unit has no type')
  return unit[0] & 0x1f
}

/** `avc1.PPCCLL` from an SPS: profile, constraints, level. */
export function codecString(sps: Buffer): string {
  if (sps.length < 4) throw new Error('SPS is too short to carry a profile and level')
  if (nalType(sps) !== NAL_SPS) throw new Error(`expected an SPS (type 7), got type ${nalType(sps)}`)
  const hex = (n: number): string => n.toString(16).padStart(2, '0')
  return `avc1.${hex(sps[1])}${hex(sps[2])}${hex(sps[3])}`
}

/** Prefix each NAL unit with its 32-bit length (lengthSizeMinusOne = 3). */
export function toAvcc(units: Buffer[]): Buffer {
  let total = 0
  for (const unit of units) total += 4 + unit.length
  const out = Buffer.allocUnsafe(total)
  let at = 0
  for (const unit of units) {
    out.writeUInt32BE(unit.length, at)
    unit.copy(out, at + 4)
    at += 4 + unit.length
  }
  return out
}

/** The AVCDecoderConfigurationRecord passed to VideoDecoder.configure as description. */
export function avcC(sps: Buffer, pps: Buffer): Buffer {
  if (sps.length === 0) throw new Error('avcC needs an SPS')
  if (pps.length === 0) throw new Error('avcC needs a PPS')
  const out = Buffer.allocUnsafe(11 + sps.length + pps.length)
  out[0] = 1
  out[1] = sps[1] ?? 0
  out[2] = sps[2] ?? 0
  out[3] = sps[3] ?? 0
  out[4] = 0xff
  out[5] = 0xe1
  out.writeUInt16BE(sps.length, 6)
  sps.copy(out, 8)
  const at = 8 + sps.length
  out[at] = 1
  out.writeUInt16BE(pps.length, at + 1)
  pps.copy(out, at + 3)
  return out
}

/** SPS/PPS carried in one frame's NAL units, if both are present. */
export function parameterSets(units: Buffer[]): { sps: Buffer; pps: Buffer } | null {
  let sps: Buffer | null = null
  let pps: Buffer | null = null
  for (const unit of units) {
    if (unit.length === 0) continue
    const type = nalType(unit)
    if (type === NAL_SPS && !sps) sps = unit
    else if (type === NAL_PPS && !pps) pps = unit
  }
  return sps && pps ? { sps, pps } : null
}
