import type { DeviceBasic, HdcTarget } from '@shared/types'

const RAW_KEYS = {
  MODEL: 'const.product.model',
  BRAND: 'const.product.brand',
  MARKET: 'const.product.name',
  SOFTWARE: 'const.product.software.version',
  OSFULL: 'const.ohos.fullname',
  OSVER: 'const.product.os.dist.version',
  API: 'const.ohos.apiversion',
  ABI: 'const.product.cpu.abilist',
  TYPE: 'const.product.devicetype',
  PATCH: 'const.ohos.version.security_patch'
} as const

const PARAMS = (Object.keys(RAW_KEYS) as Array<keyof typeof RAW_KEYS>).map(
  (key) => [key, RAW_KEYS[key]] as const
)

/** 一条 shell 命令读取全部基础属性，减少 HDC 往返次数。 */
export const DEVICE_PARAM_COMMAND = PARAMS.map(
  ([key, param]) => `echo ${key}=$(param get ${param})`
).join('; ')

/** 解析 `hdc list targets -v` 输出。 */
export function parseTargets(output: string): HdcTarget[] {
  const targets: HdcTarget[] = []
  const seen = new Set<string>()
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || /^\[empty\]$/i.test(line) || /^empty$/i.test(line)) continue
    const cols = line.split(/\s+/)
    const serial = cols[0]
    if (!serial || /^list$/i.test(serial) || serial.startsWith('[')) continue
    if (seen.has(serial)) continue
    seen.add(serial)
    const transport = cols[1] ?? ''
    const status = cols[2] ?? ''
    const rest = cols.slice(1).join(' ')
    const connected = /connected/i.test(rest) && !/disconnected/i.test(rest)
    targets.push({ serial, transport, status: status || (connected ? 'Connected' : 'Offline'), connected })
  }
  return targets
}

export function parseDeviceBasic(output: string, serial: string): DeviceBasic {
  const values: Record<string, string> = {}
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim()
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    if (!(key in RAW_KEYS) || key in values) continue
    values[key] = line.slice(eq + 1).trim()
  }

  const model = values.MODEL || serial
  return {
    serial,
    model,
    brand: values.BRAND || '',
    marketName: values.MARKET || model,
    softwareVersion: values.SOFTWARE || '',
    osFullName: values.OSFULL || '',
    osVersion: values.OSVER || '',
    apiVersion: values.API || '',
    abi: values.ABI || '',
    deviceType: values.TYPE || '',
    securityPatch: values.PATCH || ''
  }
}

export async function fetchDeviceBasic(
  shell: (serial: string, command: string) => Promise<string>,
  serial: string
): Promise<DeviceBasic> {
  const output = await shell(serial, DEVICE_PARAM_COMMAND)
  return parseDeviceBasic(output, serial)
}
