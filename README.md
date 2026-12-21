# 鸿蒙工具箱

面向华为鸿蒙手机的 Windows 桌面工具箱。通过 HDC 连接手机，提供 H.264 高清实时投屏与屏幕控制、应用管理、电量与性能监控、HAP 安装和系统日志查看等能力，不依赖 Root。

界面与功能布局参考了 [oneplus-toolbox](https://github.com/Chihiro-bit/oneplus-toolbox) 的功能页组织方式（侧边导航、设备概览、应用列表、性能卡片、底部操作日志）；依赖 Android Bootloader / Root / 9008 等鸿蒙手机不提供的能力没有纳入本工具。

## 功能

| 页面 | 已实现的能力 |
| --- | --- |
| **概览** | 显示型号、品牌、系统版本、API 版本、芯片架构、安全补丁、序列号和连接方式；实时显示电量、电池温度和存储占用；常用功能入口 |
| **屏幕控制** | 优先使用设备侧投屏扩展进行 H.264 硬件编码实时投屏（30 / 60 fps 画质档），WebCodecs 本机解码；鼠标点击、滑动通过设备侧 uitest 代理低延迟注入；注入返回 / 桌面按键；向手机当前焦点输入文字；保存截图。设备不支持高清通道时自动切换为兼容抓帧并在页面标明原因 |
| **应用管理** | 读取可启动应用列表（搜索、全部 / 第三方 / 系统筛选）；按名称启动应用；查看应用详情；强行停止；清除缓存；第三方应用可清除数据、卸载 |
| **电量与性能** | 每 2.5 秒采样电量、电池温度、CPU 使用率、内存占用；绘制最近约 15 分钟的趋势图；显示电流、电压、电池健康、存储空间和实时上下行网速 |
| **系统工具** | 选择或拖入 `.hap` / `.hsp` / `.app` 安装包并通过 HDC 覆盖安装；唤醒屏幕、关闭屏幕；重启手机；快捷截屏；系统日志入口与操作日志目录 |
| **系统日志** | 读取手机 `hilog` 缓冲区，按级别（错误 / 警告 / 信息 / 调试）和关键词筛选；自动刷新；导出筛选后的日志 |
| **设置** | 检测连接、重新选择 `hdc.exe` 或恢复自动检测；切换浅色 / 深色 / 跟随系统主题；查看版本信息；打开数据目录与操作日志目录 |
| **操作日志** | 底部可展开面板记录连接设备、安装应用、清理数据等操作；同时按天写入本地日志目录，保留 30 天 |

### 界面截图

| 电量与性能 | 系统工具 |
| --- | --- |
| ![电量与性能](docs/screenshots/monitor.png) | ![系统工具](docs/screenshots/tools.png) |

### 独立投屏窗口

点击侧边栏或概览中的「屏幕控制」打开独立窗口。可以拖动标题栏、缩放窗口或双击标题栏最大化。再次点击「屏幕控制」会恢复并聚焦已有窗口。切换主窗口页面或最小化主窗口不会停止投屏。

底部工具栏从左到右依次为返回、桌面、输入文字、保存截图、画面设置和窗口置顶。画面设置中可以切换画质，兼容模式下可暂停、调整抓帧间隔或重试高清投屏。按 Esc 收起面板。

投屏跟随主窗口选择的设备。关闭投屏窗口会结束投屏，工具箱仍可使用。退出主窗口会同时关闭投屏。

### 高清投屏是如何实现的

- 打开「屏幕控制」后，工具箱先尝试 7.0 WebSocket 投屏通道（设备侧 7.0 编码扩展，TCP 5013 + `hdc fport`），失败时再尝试 SDK 内置的 6.8 gRPC 通道；两条通道都不可用时切换到 `snapshot_display` 兼容抓帧，并在页面顶部与控件区显示当前模式及失败原因。
- 设备侧扩展将屏幕 H.264 硬件编码后通过 HDC 隧道送到电脑；主进程把 Annex-B 转为 AVCC 并生成 `avcC`，渲染进程使用 Chromium 自带的 WebCodecs `VideoDecoder` 解码，解码出的 `VideoFrame` 直接画到 `<canvas>`，不经过 ffmpeg 子进程、MSE 或重新封装。
- 鼠标点击、长按、拖动通过第二条设备侧代理通道注入（`touchDown` / `touchMove` / `touchUp` 逐条发送，不再为每次操作启动一条 HDC shell 命令）。键盘按键和文字输入仍走 uitest CLI，截图仍走 `snapshot_display`，可与高清流同时使用。
- 三个画质档位：**流畅（60 fps · 3× 缩小）**、**均衡（30 fps · 2× 缩小，默认）**、**高清（30 fps · 原始分辨率）**。切换档位会重启设备侧编码器；首次启动通常需要 2–5 秒。
- 画面编码是脏区驱动的：静止画面只发送很少的帧，有变化时恢复目标帧率。设备侧扩展由 uitest-sdk 随包提供并自动推送到 `/data/local/tmp`，不需要额外安装手机端 HAP。

在 nova 12 Pro（OpenHarmony 7.0.0.111）上的联调结果：均衡档连续拖动时解码绘制 66 帧 / 2.19 秒（约 30.2 fps），流畅档连续拖动时 97 帧 / 1.43 秒（约 60 fps 档实测略高于 60 fps，含测量窗口误差），`touchMove` IPC 往返平均约 6.4–6.7 ms。与旧的 `snapshot_display` 兼容抓帧（约 1–2 fps，每次操作需等待 HDC 命令往返）相比，画面和操控延迟都是数量级的改善。

## 使用前准备

1. 使用支持数据传输的 USB 数据线连接手机和电脑。
2. 在手机上开启开发者模式与 USB 调试：
   - 「设置 → 关于手机」连续点击版本号，开启开发者模式；
   - 在「设置 → 系统和更新 → 开发人员选项」中打开 **USB 调试**；
   - 电脑出现调试授权提示时，在手机上选择允许。
3. 打开工具箱，设备识别成功后会自动显示在侧边栏与概览页。

工具箱已内置 `hdc.exe` 和 `libusb_shared.dll`，正常使用时无需单独安装 DevEco Studio。若内置工具无法识别设备，可以在「设置 → 手机连接」中手动选择 DevEco Studio 或 OpenHarmony SDK `toolchains` 目录里的 `hdc.exe`。

## 使用说明与边界

- **屏幕控制优先使用高清实时投屏。** 高清模式对手机系统版本和 uitest 扩展有要求；如果设备不支持，页面会明确显示「兼容抓帧」及原因，此时画面约每秒更新一次。高清模式需要手机保持亮屏；锁屏或静止画面下只会收到少量帧，解锁并操作后即恢复流畅。
- **设备侧扩展自动推送。** 高清投屏使用 `uitest-sdk` 内的 `agent.so`、6.8 `libscreen_casting.z.so` 以及来自 hscrcpy 项目的 7.0 WebSocket 扩展（均为公开仓库中提供的华为签名构建，原样分发）。工具箱通过 HDC 把它们推送到 `/data/local/tmp` 并只在当前会话中启动，不改动系统分区，也不安装手机端 HAP。
- **首次读取应用列表需要几秒到十几秒。** 工具箱逐个读取应用启动信息，并带有进度显示和本地缓存；之后打开会直接使用缓存。点击「刷新」会重新读取。
- **系统应用有保护限制。** 工具箱只允许对系统应用执行打开、强行停止和清除缓存；清除数据和卸载仅对第三方应用开放，避免误操作系统组件。
- **安装包必须已签名。** HAP 安装使用 `hdc install -r` 覆盖安装，安装包需要已签名并与手机系统兼容；签名无效、版本不兼容等错误会原样显示在页面上。
- **重启后会自动重连。** 发送重启指令后手机暂时从 HDC 断开，重新启动并允许调试后会再次出现；如果手机处于锁屏状态，屏幕控制需要先解锁。
- **访问范围。** 读取系统日志、性能信息和应用列表均通过公开的 HDC / 系统服务接口完成；不修改系统分区、不刷机、不尝试绕过签名或系统权限。

## 未纳入的功能

以下能力来自 oneplus-toolbox，但在一台普通 HarmonyOS 手机上通过 HDC 没有可靠、可公开调用的实现方式，因此本工具没有做成页面或按钮：

- Bootloader 解锁 / 上锁、一键 Root、A/B 槽位切换、9008（EDL）刷写；
- 开机诊断、救援与恢复、全量 OTA 固件查找；
- 应用双开、预装应用免 Root 卸载 / 冻结、应用备份；
- 按应用统计耗电与流量排行（系统没有通过 HDC 提供给第三方工具的公开查询接口）；
- 手机内部存储文件浏览 / 拖拽传输（HDC shell 没有访问用户存储的权限）、无线调试、内置 magisk 模块管理、自动更新；
- 屏幕控制页之外的独立图形化“重启与模式”页面（目前普通重启、唤醒、息屏放在「系统工具」中）。

## 从源码运行

环境要求：Windows 10 / 11 x64、Node.js 22 或更高版本、npm。

```bash
npm install
npm run dev       # 开发模式启动 Electron
npm run build     # 构建 out/
npm test          # 解析器单元测试
npm run typecheck # TypeScript 类型检查
npm run dist      # 打包 Windows 便携版到 release/
```

打包脚本会通过 `scripts/prepare-tools.mjs` 从本机 SDK 刷新 `resources/bin` 里的 HDC 工具；找不到 SDK 时沿用仓库中已准备好的文件。

可选环境变量 `HARMONY_TOOLBOX_USER_DATA` 可以指定数据目录（设置、日志、缓存和临时帧文件），适合便携使用或自动化测试：

```powershell
$env:HARMONY_TOOLBOX_USER_DATA = "D:\HarmonyToolboxData"
.\node_modules\electron\dist\electron.exe .
```

## 技术结构

```text
src/
  main/                 Electron 主进程
    index.ts            窗口、IPC、连接状态、应用与工具操作
    hdc.ts              HDC 可执行文件探测与 execFile 封装
    device.ts           设备属性、目标列表解析
    apps.ts             应用扫描（bm dump）、缓存与启动参数候选
    monitor.ts          BatteryService、/proc、df 采样与趋势缓存
    screen.ts           snapshot_display 抓帧、JPEG 检查、uitest 辅助
    avc.ts              Annex-B → AVCC、avcC 生成
    stream.ts           H.264 投屏会话、WS / gRPC 通道选择、触摸与帧转发
    settings.ts         设置持久化
    logbus.ts           操作日志内存队列与按天落盘
  preload/              contextBridge 暴露受控 API
  renderer/             React 19 + TypeScript 界面
    useHdCast.ts        WebCodecs 解码、HD 尝试与失败回退
  shared/               主进程与渲染进程共享的类型、hilog 解析
test/                   Vitest 解析器测试
resources/bin/          内置 hdc.exe、libusb_shared.dll、NOTICE.txt
resources/uitest/       高清投屏与输入代理的设备侧扩展、许可文件
scripts/                图标生成、HDC 工具准备
```

实现要点：

- 所有 HDC 调用都通过 `execFile` 传入参数数组，不拼接本机 shell 命令。
- 应用包名、ability 名、坐标和安装包路径在进入 IPC 后都会校验；设备端命令使用固定模板或数值参数。
- 主进程不执行远程下载的脚本；内置 HDC 来自 OpenHarmony SDK，许可信息见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 和 `resources/bin/NOTICE.txt`。
- 渲染进程开启 `contextIsolation`，关闭 `nodeIntegration`，并限制页面导航和新窗口。
- 性能数据与截图只保存在本机内存 / 用户数据目录中，不发送到网络。
- 高清投屏使用 [uitest-sdk](https://github.com/growvv/uitest-sdk)（MIT）与来自 [hscrcpy](https://github.com/OldBeer1/hscrcpy)（Apache-2.0）的 7.0 WebSocket 扩展；设备侧二进制由华为签名，许可与来源记录在 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 和 `resources/uitest/` 中。

## 许可

项目代码使用 [MIT License](LICENSE)。内置 HDC 工具、uitest 扩展和其他第三方组件保留各自原始许可，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
