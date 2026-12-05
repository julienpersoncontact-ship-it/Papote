import { contextBridge, ipcRenderer } from 'electron'
import { CONV_PREFIX, type PapoteApi } from '../shared/ipc'

const api: PapoteApi & { toastClick(roomId: string): void } = {
  session: {
    load: () => ipcRenderer.invoke('session:load'),
    save: (s) => ipcRenderer.invoke('session:save', s),
    clear: () => ipcRenderer.invoke('session:clear')
  },
  oauthPrepare: () => ipcRenderer.invoke('oauth:prepare'),
  oauthAuthorize: (url) => ipcRenderer.invoke('oauth:authorize', url),
  shake: (roomId) => ipcRenderer.send('shake', roomId),
  attention: (roomId) => ipcRenderer.send('attention', roomId),
  toast: (req) => ipcRenderer.send('toast', req),
  toastClick: (roomId) => ipcRenderer.send('toast-click', roomId),
  openExternal: (url) => ipcRenderer.send('open-external', url),
  onOpenRoom: (cb) => {
    ipcRenderer.on('open-room', (_e, roomId: string) => cb(roomId))
  },
  convFrameName: (roomId) => CONV_PREFIX + roomId
}

contextBridge.exposeInMainWorld('papote', api)
