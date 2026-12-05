import { createRoot, type Root } from 'react-dom/client'
import { app } from '../backend/app'
import { papote } from '../platform'
import { ConversationWindow } from './ConversationWindow'
import { applyTheme, onThemeChange } from '../theme'

interface OpenConv {
  win: Window
  root: Root
}

const open = new Map<string, OpenConv>()

/**
 * Conversation windows are opened from the contact-list renderer, so they run in its JS context:
 * one Supabase client and one set of keys serve every window. Each gets its own React root.
 */
function openConversation(roomId: string, focus: boolean): void {
  const existing = open.get(roomId)
  if (existing && !existing.win.closed) {
    if (focus) existing.win.focus()
    return
  }
  const win = window.open('about:blank', papote.convFrameName(roomId))
  if (!win) return
  const doc = win.document
  doc.open()
  doc.write('<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Conversation</title></head><body><div id="root"></div></body></html>')
  doc.close()
  // Reuse the main window's styles (Vite injects <style> in dev, <link> in production).
  for (const node of Array.from(document.head.querySelectorAll('style, link[rel="stylesheet"]'))) {
    const clone = node.cloneNode(true) as HTMLElement
    if (clone instanceof HTMLLinkElement) clone.href = (node as HTMLLinkElement).href
    doc.head.appendChild(clone)
  }
  doc.body.className = document.body.className
  applyTheme(doc)
  const stopTheme = onThemeChange((t) => applyTheme(doc, t))
  const root = createRoot(doc.getElementById('root')!)
  root.render(<ConversationWindow roomId={roomId} win={win} />)
  open.set(roomId, { win, root })
  win.addEventListener('pagehide', () => {
    root.unmount()
    stopTheme()
    open.delete(roomId)
  })
  if (!focus) win.blur()
}

export function installWindowHooks(): void {
  app.openConversation = openConversation
  app.isConversationOpen = (roomId) => !!open.get(roomId) && !open.get(roomId)!.win.closed
  app.isConversationFocused = (roomId) => {
    const c = open.get(roomId)
    return !!c && !c.win.closed && c.win.document.hasFocus()
  }
  papote.onOpenRoom((roomId) => openConversation(roomId, true))
  window.addEventListener('beforeunload', () => open.forEach((c) => c.win.close()))
}
