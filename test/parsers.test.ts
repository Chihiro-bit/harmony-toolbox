import { describe, expect, it } from 'vitest'
import { parseHilogLine } from '../src/shared/hilog'
import {
  abilityCandidates,
  buildMetaCommand,
  parseLabelList,
  parseMetaOutput
} from '../src/main/apps'
import { DEVICE_PARAM_COMMAND, parseDeviceBasic, parseTargets } from '../src/main/device'
import {
  MONITOR_COMMAND,
  parseBatterySection,
  parseMonitorDump
} from '../src/main/monitor'
import { parseJpegSize, shellQuote, usefulError } from '../src/main/screen'

describe('HDC 目标与设备信息解析', () => {
  it('解析 hdc list targets -v 输出', () => {
    const output = [
      'TESTDEVICE000001\t\tUSB\tConnected\tlocalhost\thdc',
      '192.168.1.8:8710\t\tTCP\tOffline\tlocalhost\thdc',
      '[Empty]'
    ].join('\n')
    const targets = parseTargets(output)
    expect(targets).toHaveLength(2)
    expect(targets[0]).toMatchObject({
      serial: 'TESTDEVICE000001',
      transport: 'USB',
      connected: true
    })
    expect(targets[1]).toMatchObject({ serial: '192.168.1.8:8710', connected: false })
    expect(parseTargets('')).toEqual([])
    expect(parseTargets('Empty')).toEqual([])
  })

  it('解析设备属性命令输出', () => {
    const command = DEVICE_PARAM_COMMAND
    for (const key of ['MODEL', 'BRAND', 'SOFTWARE', 'OSFULL', 'API', 'ABI', 'PATCH']) {
      expect(command).toContain(`echo ${key}=$`)
    }
    const info = parseDeviceBasic(
      [
        'MODEL=ADA-AL00',
        'BRAND=HUAWEI',
        'MARKET=nova 12 Pro',
        'SOFTWARE=ADA-AL00 7.0.0.111(SP16C00E111R4P2)',
        'OSFULL=OpenHarmony-7.0.0.111',
        'OSVER=7.0.0',
        'API=26',
        'ABI=arm64-v8a',
        'TYPE=phone',
        'PATCH=2026/10/01',
        'stray line without equals'
      ].join('\n'),
      'TESTDEVICE000001'
    )
    expect(info).toMatchObject({
      model: 'ADA-AL00',
      marketName: 'nova 12 Pro',
      apiVersion: '26',
      abi: 'arm64-v8a',
      serial: 'TESTDEVICE000001'
    })
    expect(info.softwareVersion).toContain('SP16C00E111R4P2')
    const fallback = parseDeviceBasic('', 'SERIAL')
    expect(fallback.marketName).toBe('SERIAL')
  })
})

describe('应用列表解析', () => {
  it('解析 bm dump -a -l 的 JSON 数组', () => {
    const labels = parseLabelList(
      JSON.stringify([
        { bundleName: 'com.huawei.hmos.calculator', label: '计算器' },
        { bundleName: 'com.example.blank', label: '' },
        { bundleName: 'com.huawei.hmos.calculator', label: '重复项' }
      ])
    )
    expect(labels).toEqual([
      { bundleName: 'com.huawei.hmos.calculator', label: '计算器' },
      { bundleName: 'com.example.blank', label: 'com.example.blank' }
    ])
  })

  it('JSON 损坏时使用正则兜底', () => {
    const labels = parseLabelList('not json\n[{"bundleName": "com.a.b", "label": "示例"}')
    expect(labels).toEqual([{ bundleName: 'com.a.b', label: '示例' }])
  })

  it('解析设备端元数据行', () => {
    const meta = parseMetaOutput(
      'warning: something\nEntryAbility|1| true,|1.2.3\n'
    )
    expect(meta).toEqual({
      mainAbility: 'EntryAbility',
      homeCount: 1,
      system: true,
      versionName: '1.2.3'
    })
    expect(parseMetaOutput('no data').homeCount).toBe(0)
    expect(parseMetaOutput('bad name|0| false,|').mainAbility).toBe('')
  })

  it('生成元数据命令时只允许合法包名', () => {
    const command = buildMetaCommand('com.huawei.hmos.calculator', 3)
    expect(command).toContain('bm dump -n com.huawei.hmos.calculator')
    expect(command).toContain('/data/local/tmp/.htbox_meta_3')
    expect(command).toContain('rm -f /data/local/tmp/.htbox_meta_3')
    expect(command).toContain('ohos.want.action.home')
    expect(command).toContain('versionName')
  })

  it('按系统应用的实际规则生成启动参数候选', () => {
    const full = abilityCandidates({
      bundleName: 'com.huawei.hmos.calculator',
      label: '计算器',
      system: true,
      versionName: '',
      mainAbility: 'com.huawei.hmos.calculator.CalculatorAbility',
      homeCount: 1
    })
    expect(full).toEqual([
      'com.huawei.hmos.calculator.CalculatorAbility',
      'CalculatorAbility'
    ])
    const short = abilityCandidates({
      bundleName: 'com.huawei.hmos.settings',
      label: '设置',
      system: true,
      versionName: '',
      mainAbility: 'MainAbility',
      homeCount: 1,
      launchArg: 'com.huawei.hmos.settings.MainAbility'
    })
    expect(short[0]).toBe('com.huawei.hmos.settings.MainAbility')
    expect(short).toContain('MainAbility')
    expect(short).toContain('com.huawei.hmos.settings.MainAbility')
  })
})

describe('性能数据解析', () => {
  const batteryText = [
    'capacity: 83 ',
    'batteryLevel: 3 ',
    'chargingStatus: 1 ',
    'healthState: 1 ',
    'pluggedType: 2 ',
    'voltage: 4243410 ',
    'technology: Li-poly ',
    'nowCurrent: 270 ',
    'temperature: 200 '
  ].join('\n')

  it('解析电池字段并换算单位', () => {
    expect(parseBatterySection(batteryText)).toEqual({
      capacity: 83,
      charging: true,
      pluggedType: 2,
      temperature: 20,
      voltageV: 4.24341,
      currentMa: 270,
      healthState: 1,
      technology: 'Li-poly'
    })
    expect(parseBatterySection('').capacity).toBeNull()
  })

  it('解析一次完整监控采样', () => {
    const dump = [
      '@@BAT@@',
      batteryText,
      '@@MEM@@',
      'MemTotal:       11937672 kB',
      'MemFree:          664984 kB',
      'MemAvailable:    4506624 kB',
      'Buffers:               0 kB',
      'Cached:          5496888 kB',
      '@@DF@@',
      'Filesystem                                        1K-blocks     Used Available Use% Mounted on',
      '/dev/block/platform/fab00000.ufs/by-name/userdata 487587840 30263256 457193512   7% /data',
      '@@CPU@@',
      '8',
      'cpu  400458 18646 348871 3947533 3905 17372 0 0 0 0',
      '@@NET@@',
      'Inter-|   Receive                                                |  Transmit',
      ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo frame compressed multicast',
      '    lo: 100 1 0 0 0 0 0 0 100 1 0 0 0 0 0 0',
      ' wlan0: 1000 10 0 0 0 0 0 0 2000 20 0 0 0 0 0 0',
      '@@END@@'
    ].join('\n')
    expect(MONITOR_COMMAND).toContain('@@BAT@@')
    const raw = parseMonitorDump(dump)
    expect(raw.battery.capacity).toBe(83)
    expect(raw.memoryTotalBytes).toBe(11937672 * 1024)
    expect(raw.memoryUsedBytes).toBe((11937672 - 4506624) * 1024)
    expect(raw.storageTotalBytes).toBe(487587840 * 1024)
    expect(raw.storageUsedBytes).toBe(30263256 * 1024)
    expect(raw.cpuCores).toBe(8)
    expect(raw.cpuIdleTicks).toBe(3947533 + 3905)
    expect(raw.cpuTotalTicks).toBe(400458 + 18646 + 348871 + 3947533 + 3905 + 17372)
    expect(raw.netRxBytes).toBe(1000)
    expect(raw.netTxBytes).toBe(2000)
    expect(() => parseMonitorDump('broken')).toThrow()
  })
})

describe('系统日志解析', () => {
  it('解析 hilog 行并保留原始文本', () => {
    const raw = '12-20 20:26:57.841   846 10929 W C02160/hiaiserver/RUNTIME: WaitCompletion:487 engine pendingNum_.val = 0'
    expect(parseHilogLine(raw)).toMatchObject({
      valid: true,
      date: '12-20',
      time: '20:26:57.841',
      pid: '846',
      tid: '10929',
      level: 'W',
      source: 'C02160/hiaiserver/RUNTIME',
      message: 'WaitCompletion:487 engine pendingNum_.val = 0'
    })
    expect(parseHilogLine('plain line')).toMatchObject({ valid: false, level: '?', raw: 'plain line' })
  })
})

describe('屏幕与工具辅助函数', () => {
  it('从 JPEG SOF 段读取分辨率', () => {
    const buffer = Buffer.from([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x0a, 0xd8, 0x04, 0xc8,
      0, 0, 0, 0, 0, 0, 0, 0
    ])
    expect(parseJpegSize(buffer)).toEqual({ width: 1224, height: 2776 })
    expect(parseJpegSize(Buffer.from('not jpeg'))).toBeNull()
  })

  it('为设备 shell 转义单引号', () => {
    expect(shellQuote("it's ok")).toBe("'it'\\''s ok'")
    expect(shellQuote('wlan')).toBe("'wlan'")
  })

  it('从 HDC 输出里提取适合展示的错误行', () => {
    expect(
      usefulError('[Info] something\nerror: failed to install bundle\nmore', 'fallback')
    ).toBe('failed to install bundle')
    expect(usefulError('', 'fallback text')).toBe('fallback text')
  })
})
