// 把本机 OpenHarmony/DevEco Studio SDK 中的 HDC 工具复制到 resources/bin，供开发和打包使用。
import { copyFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const targetDir = join(root, 'resources', 'bin')

function collectSdkCandidates(base) {
  const out = []
  const direct = join(base, 'toolchains', 'hdc.exe')
  if (existsSync(direct)) out.push(direct)
  try {
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const nested = join(base, entry.name, 'toolchains', 'hdc.exe')
      if (existsSync(nested)) out.push(nested)
    }
  } catch {
    // ignore
  }
  return out
}

const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
const sdkBases = [
  process.env.OHOS_SDK_HOME,
  process.env.DEVECO_SDK_HOME,
  process.env.HARMONY_SDK_HOME,
  join(localAppData, 'OpenHarmony', 'Sdk'),
  join(localAppData, 'Huawei', 'Sdk'),
  join(localAppData, 'Huawei', 'HarmonyOS', 'Sdk')
].filter(Boolean)

const candidates = [
  process.env.HDC_PATH,
  ...sdkBases.flatMap(collectSdkCandidates),
  'C:/Program Files/Huawei/DevEco Studio/sdk/default/openharmony/toolchains/hdc.exe',
  'C:/Program Files/Huawei/DevEco Studio/sdk/default/hms/toolchains/hdc.exe',
  'C:/Program Files/Huawei/DevEco Studio/tools/openharmony/sdk/default/openharmony/toolchains/hdc.exe'
].filter(Boolean)

const found = candidates.find((p) => p && existsSync(p))
if (!found) {
  if (existsSync(join(targetDir, 'hdc.exe'))) {
    console.log('未找到新的 hdc.exe，继续使用 resources/bin 中已有的工具。')
    process.exit(0)
  }
  console.error('未找到 hdc.exe。请安装 OpenHarmony SDK / DevEco Studio，或设置 HDC_PATH 环境变量。')
  process.exit(1)
}

const sourceDir = dirname(found)
import { mkdirSync } from 'node:fs'
mkdirSync(targetDir, { recursive: true })
for (const name of ['hdc.exe', 'libusb_shared.dll', 'NOTICE.txt']) {
  const src = join(sourceDir, name)
  if (existsSync(src) && statSync(src).isFile()) {
    copyFileSync(src, join(targetDir, name))
    console.log(`copied ${name} <- ${src}`)
  }
}
console.log(`HDC 工具已准备完成：${join(targetDir, 'hdc.exe')}`)
