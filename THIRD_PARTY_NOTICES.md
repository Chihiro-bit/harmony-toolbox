# Third-Party Notices

## OpenHarmony HDC

`resources/bin/hdc.exe` and `resources/bin/libusb_shared.dll` are copied from the
OpenHarmony SDK toolchains (HDC 3.2.0f, OpenHarmony SDK 26.0.0) on the build
machine. They are used as external command-line tools to communicate with a
connected HarmonyOS / OpenHarmony device.

- Original license and notice: `resources/bin/NOTICE.txt` (copied from the SDK toolchains directory).
- The files are redistributed unmodified.

## Electron, React and other npm packages

The application bundles Electron and uses React, lucide-react, electron-vite,
electron-builder, TypeScript, Vite and Vitest at build time. Their licenses are
included in the generated application resources and `node_modules` packages.

## uitest-sdk

`uitest-sdk` 0.11.2 is used for HDC port forwarding, the device-side agent
connection and H.264 casting control. Its source code is MIT-licensed:
<https://github.com/growvv/uitest-sdk>.

The following files are copied unmodified from the published `uitest-sdk`
package (`assets/arm64/`) into `resources/uitest/arm64/`:

| File | Version | Bytes | MD5 |
| --- | --- | --- | --- |
| `agent.so` | 1.1.10 | 600246 | `ebd787f91a55c968d837f09e80ad10cd` |
| `libscreen_casting.z.so` | 6.8-20260801 | 247989 | `8c8df9a96af21aac71d5091ffa0b1477` |

As documented in the package's `NOTICE` (copied to
`resources/uitest/NOTICE-uitest-sdk.txt`), these device-side extensions are
produced and signed by Huawei Technologies as part of DevEco Studio / DevEco
Testing. The MIT license of uitest-sdk does not cover these binaries; they are
redistributed unmodified and are pushed over HDC only for the duration of a
user-started casting session.

## hscrcpy 7.0 WebSocket casting extension

`resources/uitest/arm64/libscrcpy_server_unix_7.0-20260930.z.so` is taken
unmodified from the `server/` directory of the public hscrcpy repository:
<https://github.com/OldBeer1/hscrcpy> (commit `caafe1cd7133bd7535c8aaa3740044fb92eca3cd`).

- Size: 260278 bytes
- MD5: `48bb6ccbd6b7ee5ff99b447e66d361ff`
- SHA-256: `d2554fd65e0b4f716c930c9ee665e0701f04e1f88f19c572630958610b4a89ae`
- hscrcpy's repository license is Apache-2.0; the license text is copied to
  `resources/uitest/LICENSE-hscrcpy.txt`.
- The binary is a Huawei-signed uitest extension built for the HarmonyOS 7.0
  casting protocol. It is loaded only as an external device-side extension via
  HDC and is not linked into the toolbox.

## OpenHarmony HDC

The HDC section at the top of this file remains applicable: the bundled
`hdc.exe` and `libusb_shared.dll` come from OpenHarmony SDK 26.0.0 and carry
their original `NOTICE.txt`.
