/**
 * Appearance: light, dark, or "system" (follows the phone/computer setting, the default).
 * Saved on this device; applied as <html data-theme="…">, the CSS does the rest.
 */
export type Theme = 'light' | 'dark' | 'system'

const KEY = 'papote-theme'
const listeners = new Set<(t: Theme) => void>()

export function getTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY)
    return t === 'light' || t === 'dark' ? t : 'system'
  } catch {
    return 'system'
  }
}

function isDark(t: Theme): boolean {
  return t === 'dark' || (t === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches)
}

/** Applies the theme to a document (the main window, and each conversation window on PC). */
export function applyTheme(doc: Document = document, t: Theme = getTheme()): void {
  doc.documentElement.dataset.theme = t
  // Colour of the phone's status bar / browser bar.
  const meta = doc.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', isDark(t) ? '#13283b' : '#1a8fe0')
}

export function setTheme(t: Theme): void {
  try {
    localStorage.setItem(KEY, t)
  } catch {
    /* private browsing: kept for this visit only */
  }
  applyTheme(document, t)
  listeners.forEach((l) => l(t))
}

/** Lets other windows (PC conversation windows) follow a change. */
export function onThemeChange(l: (t: Theme) => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

// "Système": follow the device when it switches between light and dark (e.g. at night).
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme())
