/**
 * Browser stand-in for the Electron bridge (window.papote). Imported first by src/web/main.tsx,
 * so it is in place before any Papote module reads it.
 */
import type { PapoteApi, StoredSession, ToastRequest } from '../shared/ipc'

const KEY = 'papote-session'
const openRoomListeners: Array<(roomId: string) => void> = []

function notify(req: ToastRequest): void {
  // Only when Papote isn't on screen; inside the app the contact list already shows it.
  if (!document.hidden || typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  try {
    const n = new Notification(req.title, { body: req.body, icon: './icon.png', tag: req.roomId })
    n.onclick = () => {
      window.focus()
      if (req.roomId) openRoomListeners.forEach((cb) => cb(req.roomId!))
      n.close()
    }
  } catch {
    /* some mobile browsers only allow notifications from a service worker */
  }
}

const api: PapoteApi & { toastClick(roomId: string): void } = {
  session: {
    async load() {
      try {
        const raw = localStorage.getItem(KEY)
        return raw ? (JSON.parse(raw) as StoredSession) : null
      } catch {
        return null
      }
    },
    async save(s) {
      try {
        localStorage.setItem(KEY, JSON.stringify(s))
      } catch {
        /* private browsing: the session lasts until the tab closes */
      }
    },
    async clear() {
      try {
        localStorage.removeItem(KEY)
      } catch {
        /* ignore */
      }
    }
  },
  // Google sign-in on the web is a plain redirect (see backend/client.ts); no loopback server.
  oauthPrepare: () => Promise.reject(new Error('Indisponible sur le web')),
  oauthAuthorize: () => Promise.reject(new Error('Indisponible sur le web')),
  shake() {
    const root = document.getElementById('root')
    if (!root) return
    root.classList.remove('shaking')
    void root.offsetWidth // restart the animation
    root.classList.add('shaking')
    setTimeout(() => root.classList.remove('shaking'), 700)
    navigator.vibrate?.([80, 40, 80, 40, 80])
  },
  attention() {
    navigator.vibrate?.(150)
  },
  toast: notify,
  toastClick(roomId) {
    openRoomListeners.forEach((cb) => cb(roomId))
  },
  openExternal(url) {
    window.open(url, '_blank', 'noopener')
  },
  onOpenRoom(cb) {
    openRoomListeners.push(cb)
  },
  convFrameName: (roomId) => `conv:${roomId}`
}

window.papote = api
window.papoteWeb = true
