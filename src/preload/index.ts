import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { ToolboxApi } from '@shared/types'

function subscribe<T>(channel: string, cb: (value: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, value: T): void => cb(value)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

const api: ToolboxApi = {
  getDeviceState: () => ipcRenderer.invoke('device:get'),
  refreshDevices: () => ipcRenderer.invoke('device:refresh'),
  selectDevice: (serial) => ipcRenderer.invoke('device:select', serial),
  onDeviceState: (cb) => subscribe('device:state', cb),

  getLogs: () => ipcRenderer.invoke('logs:get'),
  clearLogs: () => ipcRenderer.invoke('logs:clear'),
  openLogDir: () => ipcRenderer.invoke('logs:openDir'),
  onLog: (cb) => subscribe('log', cb),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  onSettingsChanged: (cb) => subscribe('settings:changed', cb),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  chooseHdc: () => ipcRenderer.invoke('hdc:choose'),
  resetHdc: () => ipcRenderer.invoke('hdc:reset'),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  openDataDir: () => ipcRenderer.invoke('shell:openDataDir'),

  getApps: (force) => ipcRenderer.invoke('apps:get', Boolean(force)),
  launchApp: (bundleName) => ipcRenderer.invoke('apps:launch', bundleName),
  stopApp: (bundleName) => ipcRenderer.invoke('apps:stop', bundleName),
  clearAppCache: (bundleName) => ipcRenderer.invoke('apps:clearCache', bundleName),
  clearAppData: (bundleName) => ipcRenderer.invoke('apps:clearData', bundleName),
  uninstallApp: (bundleName) => ipcRenderer.invoke('apps:uninstall', bundleName),
  onAppsProgress: (cb) => subscribe('apps:progress', cb),
  pickHap: () => ipcRenderer.invoke('dialog:pickHap'),
  installHap: (localPath) => ipcRenderer.invoke('apps:install', localPath),

  openCastWindow: () => ipcRenderer.invoke('cast:open'),
  pinCastWindow: (pinned) => ipcRenderer.invoke('cast:pin', pinned),
  getScreenFrame: () => ipcRenderer.invoke('screen:frame'),
  screenTap: (x, y) => ipcRenderer.invoke('screen:tap', x, y),
  screenSwipe: (x1, y1, x2, y2, velocity) => ipcRenderer.invoke('screen:swipe', x1, y1, x2, y2, velocity),
  screenKey: (key) => ipcRenderer.invoke('screen:key', key),
  screenText: (text) => ipcRenderer.invoke('screen:text', text),
  saveScreenshot: () => ipcRenderer.invoke('screen:saveScreenshot'),

  streamStart: (quality) => ipcRenderer.invoke('stream:start', quality),
  streamBegin: (sessionId) => ipcRenderer.invoke('stream:begin', sessionId),
  streamStop: () => ipcRenderer.invoke('stream:stop'),
  streamTouch: (action, x, y) => ipcRenderer.invoke('stream:touch', action, x, y),
  streamRequestIdr: () => ipcRenderer.invoke('stream:requestIdr'),
  onStreamFormat: (cb) => subscribe('stream:format', cb),
  onStreamFrame: (cb) => subscribe('stream:frame', cb),
  onStreamEnded: (cb) => subscribe('stream:ended', cb),

  getMonitorHistory: () => ipcRenderer.invoke('monitor:history'),
  sampleMonitor: () => ipcRenderer.invoke('monitor:sample'),

  fetchHilog: (lines) => ipcRenderer.invoke('hilog:fetch', lines),
  saveTextFile: (content, defaultName) => ipcRenderer.invoke('files:saveText', content, defaultName),

  wakeDevice: () => ipcRenderer.invoke('tools:wake'),
  sleepDevice: () => ipcRenderer.invoke('tools:sleep'),
  rebootDevice: () => ipcRenderer.invoke('tools:reboot'),

  pathForFile: (file) => webUtils.getPathForFile(file)
}

contextBridge.exposeInMainWorld('toolbox', api)
