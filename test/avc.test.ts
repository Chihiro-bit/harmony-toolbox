import { describe, expect, it } from 'vitest'
import {
  NAL_IDR,
  NAL_PPS,
  NAL_SPS,
  avcC,
  codecString,
  nalType,
  parameterSets,
  splitNalUnits,
  toAvcc
} from '../src/main/avc'

function annexB(units: Array<[number, Buffer]>, fourByte = true): Buffer {
  const parts: Buffer[] = []
  for (const [, unit] of units) {
    parts.push(Buffer.from(fourByte ? [0, 0, 0, 1] : [0, 0, 1]))
    parts.push(unit)
  }
  return Buffer.concat(parts)
}

describe('Annex-B 与 AVCC 转换', () => {
  const sps = Buffer.from([0x67, 0x64, 0x00, 0x29, 0xac, 0xd9, 0x40, 0x78])
  const pps = Buffer.from([0x68, 0xee, 0x3c, 0x80])
  const idr = Buffer.from([0x65, 0xb8, 0x40, 0x00, 0x10, 0x20])
  const delta = Buffer.from([0x41, 0x9a, 0x22, 0x11])

  it('拆分 3 字节与 4 字节起始码', () => {
    const mixed = Buffer.concat([
      Buffer.from([0, 0, 0, 1]), sps,
      Buffer.from([0, 0, 1]), pps,
      Buffer.from([0, 0, 0, 1]), idr
    ])
    expect(splitNalUnits(mixed)).toEqual([sps, pps, idr])
    expect(splitNalUnits(Buffer.from('not h264'))).toEqual([])
  })

  it('识别 NAL 类型与 SPS/PPS', () => {
    expect(nalType(sps)).toBe(NAL_SPS)
    expect(nalType(pps)).toBe(NAL_PPS)
    expect(nalType(idr)).toBe(NAL_IDR)
    const sets = parameterSets([sps, pps, idr])
    expect(sets?.sps).toEqual(sps)
    expect(sets?.pps).toEqual(pps)
    expect(parameterSets([sps, idr])).toBeNull()
  })

  it('从 SPS 生成 avc1 编码字符串', () => {
    expect(codecString(sps)).toBe('avc1.640029')
    expect(() => codecString(pps)).toThrow()
  })

  it('生成 lengthSizeMinusOne=3 的 AVCC 帧', () => {
    const avcc = toAvcc([sps, idr])
    expect(avcc.readUInt32BE(0)).toBe(sps.length)
    expect(avcc.subarray(4, 4 + sps.length)).toEqual(sps)
    const at = 4 + sps.length
    expect(avcc.readUInt32BE(at)).toBe(idr.length)
    expect(avcc.subarray(at + 4)).toEqual(idr)
  })

  it('生成供 VideoDecoder 使用的 avcC 描述', () => {
    const desc = avcC(sps, pps)
    expect(desc[0]).toBe(1)
    expect([desc[1], desc[2], desc[3]]).toEqual([0x64, 0x00, 0x29])
    expect(desc[4]).toBe(0xff)
    expect(desc[5] & 0x1f).toBe(1)
    const spsLen = desc.readUInt16BE(6)
    expect(spsLen).toBe(sps.length)
    const at = 8 + spsLen
    expect(desc[at]).toBe(1)
    expect(desc.readUInt16BE(at + 1)).toBe(pps.length)
    expect(desc.subarray(at + 3)).toEqual(pps)
  })

  it('一个关键帧块按流服务的方式转换为 AVCC 与 avcC', () => {
    const raw = annexB([[NAL_SPS, sps], [NAL_PPS, pps], [NAL_IDR, idr]])
    const units = splitNalUnits(raw)
    const sets = parameterSets(units)
    expect(sets).not.toBeNull()
    expect(codecString(sets!.sps)).toBe('avc1.640029')
    expect(avcC(sets!.sps, sets!.pps).length).toBe(11 + sps.length + pps.length)
    expect(toAvcc(units).length).toBe(units.reduce((sum, unit) => sum + 4 + unit.length, 0))

    // A parameter-set-only chunk has no slice, so the stream service skips it as a picture.
    const noSlice = splitNalUnits(annexB([[NAL_SPS, sps], [NAL_PPS, pps]]))
    expect(noSlice.some((unit) => [NAL_IDR, 1].includes(nalType(unit)))).toBe(false)
    const deltaChunk = splitNalUnits(annexB([[1, delta]]))
    expect(deltaChunk.some((unit) => [NAL_IDR, 1].includes(nalType(unit)))).toBe(true)
  })
})
