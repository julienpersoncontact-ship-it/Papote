// Must stay the first import: it installs the browser version of window.papote.
import './install'
import { StrictMode, useEffect, useRef, useState, useSyncExternalStore, type JSX } from 'react'
import { createRoot } from 'react-dom/client'
import '../renderer/styles.css'
import './web.css'
import { app } from '../renderer/backend/app'
import { unlockAudioOnFirstTouch } from '../renderer/sounds'
import { papote } from '../renderer/platform'
import { useApp } from '../renderer/ui/common'
import { Login } from '../renderer/ui/Login'
import { ContactList } from '../renderer/ui/ContactList'
import { ConversationWindow } from '../renderer/ui/ConversationWindow'
import { Logo } from '../renderer/ui/Logo'
import { useSwipe } from '../renderer/ui/gestures'
import { applyTheme } from '../renderer/theme'

applyTheme()
unlockAudioOnFirstTouch()

/**
 * On a phone there is one screen at a time: the contact list, or one conversation on top of it.
 * The open conversation follows the URL hash (#c-<id>) so the phone's Back button closes it.
 */
const current = {
  room: null as string | null,
  listeners: new Set<() => void>(),
  set(room: string | null) {
    this.room = room
    this.listeners.forEach((l) => l())
  }
}

function roomFromHash(): string | null {
  return location.hash.startsWith('#c-') ? location.hash.slice(3) : null
}

function openRoom(roomId: string): void {
  if (current.room === roomId) return
  if (current.room) history.replaceState(null, '', `#c-${roomId}`)
  else history.pushState(null, '', `#c-${roomId}`)
  current.set(roomId)
}

function closeRoom(): void {
  if (roomFromHash()) history.back()
  else current.set(null)
}

window.addEventListener('popstate', () => current.set(roomFromHash()))

// Incoming messages don't take over the screen on a phone: they show as unread in the list.
app.openConversation = (roomId, focus) => {
  if (focus) openRoom(roomId)
}
app.isConversationOpen = (roomId) => current.room === roomId
app.isConversationFocused = (roomId) => current.room === roomId && !document.hidden
papote.onOpenRoom(openRoom)

function useRoom(): string | null {
  return useSyncExternalStore(
    (l) => {
      current.listeners.add(l)
      return () => current.listeners.delete(l)
    },
    () => current.room
  )
}

// ---------- "Nouvelle version" (the page is republished by Netlify on every change) ----------
declare const __PAPOTE_BUILD__: string

function useNewVersion(): boolean {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    const check = (): void => {
      fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' })
        .then((r) => (r.ok ? (r.json() as Promise<{ build?: string }>) : null))
        .then((v) => { if (v?.build && v.build !== __PAPOTE_BUILD__) setAvailable(true) })
        .catch(() => {})
    }
    check()
    const timer = window.setInterval(check, 5 * 60 * 1000)
    const onVisible = (): void => { if (!document.hidden) check() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return available
}

function UpdateBanner(): JSX.Element | null {
  if (!useNewVersion()) return null
  return (
    <button className="update-banner" onClick={() => location.reload()}>
      ✨ Nouvelle version de Papote — <u>toucher pour actualiser</u>
    </button>
  )
}

function NotifyBanner(): JSX.Element | null {
  const [perm, setPerm] = useState(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)
  if (perm !== 'default') return null
  return (
    <div className="notify-banner">
      <span>Être prévenu des nouveaux messages ?</span>
      <button onClick={() => void Notification.requestPermission().then(setPerm, () => setPerm('denied'))}>Activer</button>
      <button className="link" onClick={() => setPerm('denied')}>Non merci</button>
    </div>
  )
}

/** A conversation on top of the list; swipe right (or the phone's Back button) to return. */
function ConversationScreen({ room }: { room: string }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useSwipe(ref, 'right', closeRoom)
  return (
    <div ref={ref} className="screen conv-screen">
      <ConversationWindow key={room} roomId={room} win={window} onBack={closeRoom} />
    </div>
  )
}

/**
 * Full screen that shrinks with the on-screen keyboard, so the message box stays visible
 * right above it (iPhone Safari otherwise slides the whole page up).
 */
function trackViewport(): void {
  const vv = window.visualViewport
  const apply = (): void => {
    const h = vv ? vv.height : window.innerHeight
    document.documentElement.style.setProperty('--app-h', `${Math.round(h)}px`)
    if (vv && vv.offsetTop) window.scrollTo(0, 0)
  }
  apply()
  vv?.addEventListener('resize', apply)
  vv?.addEventListener('scroll', apply)
  window.addEventListener('resize', apply)
}
trackViewport()

function Main(): JSX.Element {
  const s = useApp()
  const room = useRoom()
  const contactExists = !!room && s.contacts.some((c) => c.roomId === room)

  // Coming back to the page (switching apps on the phone): reconnect and refresh statuses.
  useEffect(() => {
    const onVisible = (): void => {
      if (!document.hidden) app.refreshContacts()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  if (s.phase === 'login') return <Login />
  if (s.phase === 'error') return <Login error={s.error} />
  if (s.phase !== 'ready') {
    return (
      <div className="splash">
        <Logo size={72} />
        <p>{s.phase === 'syncing' ? 'Connexion en cours…' : 'Démarrage…'}</p>
      </div>
    )
  }
  return (
    <>
      <div className="screen" hidden={!!room && contactExists}>
        <NotifyBanner />
        <ContactList />
      </div>
      {room && contactExists && <ConversationScreen room={room} />}
    </>
  )
}

current.room = roomFromHash()
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Main />
    <UpdateBanner />
  </StrictMode>
)
void app.boot()
