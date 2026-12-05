import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, safeStorage, screen, shell, Tray } from 'electron'
import { autoUpdater } from 'electron-updater'
import { createServer, type Server } from 'node:http'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONV_PREFIX, OAUTH_PORT, type StoredSession, type ToastRequest } from '../shared/ipc'

const iconPath = join(__dirname, '../../resources/icon.png')
let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
const convWindows = new Map<string, BrowserWindow>()

function rendererUrl(hash = ''): { url?: string; file?: string; hash: string } {
  const dev = process.env['ELECTRON_RENDERER_URL']
  return dev ? { url: dev + (hash ? `#${hash}` : ''), hash } : { file: join(__dirname, '../renderer/index.html'), hash }
}

function load(win: BrowserWindow, hash = ''): void {
  const target = rendererUrl(hash)
  if (target.url) void win.loadURL(target.url)
  else void win.loadFile(target.file!, { hash })
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 320,
    height: 640,
    minWidth: 260,
    minHeight: 420,
    title: 'Papote',
    icon: iconPath,
    autoHideMenuBar: true,
    backgroundColor: '#eaf3fb',
    // The Supabase client lives in this window even while it is hidden in the tray: keep its timers running.
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false, contextIsolation: true, backgroundThrottling: false }
  })

  // Conversation windows are opened by the renderer with window.open(name = "conv:<roomId>"),
  // so they share its JS context; links go to the system browser.
  mainWindow.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (frameName.startsWith(CONV_PREFIX)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 460,
          minWidth: 360,
          minHeight: 320,
          icon: iconPath,
          autoHideMenuBar: true,
          backgroundColor: '#ffffff'
        }
      }
    }
    if (/^https?:/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('did-create-window', (win, details) => {
    const name = details.frameName
    if (!name.startsWith(CONV_PREFIX)) return
    convWindows.set(name, win)
    win.on('closed', () => convWindows.delete(name))
  })

  mainWindow.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      mainWindow?.hide()
    }
  })
  load(mainWindow)
}

function createTray(): void {
  tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }))
  tray.setToolTip('Papote')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Ouvrir Papote', click: () => mainWindow?.show() },
      { type: 'separator' },
      { label: 'Quitter', click: () => { quitting = true; app.quit() } }
    ])
  )
  tray.on('click', () => mainWindow?.show())
}

// ---- Session (encrypted at rest with the OS keychain via safeStorage) ----
const sessionFile = (): string => join(app.getPath('userData'), 'session.bin')

ipcMain.handle('session:load', (): StoredSession | null => {
  const f = sessionFile()
  if (!existsSync(f) || !safeStorage.isEncryptionAvailable()) return null
  try {
    return JSON.parse(safeStorage.decryptString(readFileSync(f))) as StoredSession
  } catch {
    return null
  }
})
ipcMain.handle('session:save', (_e, s: StoredSession) => {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Chiffrement du système indisponible')
  writeFileSync(sessionFile(), safeStorage.encryptString(JSON.stringify(s)))
})
ipcMain.handle('session:clear', () => rmSync(sessionFile(), { force: true }))

// ---- OAuth loopback redirect (RFC 8252) ----
let oauthServer: Server | null = null
let oauthResolve: ((query: string) => void) | null = null

ipcMain.handle('oauth:prepare', async () => {
  // A previous attempt (browser tab closed without finishing) still holds the fixed port: free it first.
  const previous = oauthServer
  oauthServer = null
  if (previous) await new Promise<void>((r) => previous.close(() => r()))
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== '/callback') {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><meta charset="utf-8"><title>Papote</title><body style="font-family:sans-serif;padding:2em">' +
      '<h2>Connexion terminée</h2><p>Tu peux fermer cet onglet et revenir dans Papote.</p></body>')
    oauthResolve?.(url.search)
    oauthResolve = null
    mainWindow?.show()
    setTimeout(() => {
      server.close()
      if (oauthServer === server) oauthServer = null
    }, 500)
  })
  // Fixed port: Supabase only redirects to URLs listed in its settings.
  await new Promise<void>((resolve, reject) => {
    server.once('error', () => reject(new Error(`Le port ${OAUTH_PORT} est déjà utilisé : ferme l’autre Papote ou redémarre l’ordinateur.`)))
    server.listen(OAUTH_PORT, '127.0.0.1', resolve)
  })
  oauthServer = server
  return `http://127.0.0.1:${OAUTH_PORT}/callback`
})
ipcMain.handle('oauth:authorize', (_e, url: string) => {
  if (!/^https:\/\//i.test(url)) throw new Error('URL d’autorisation invalide')
  return new Promise<string>((resolve) => {
    oauthResolve = resolve
    void shell.openExternal(url)
  })
})

// ---- Window effects ----
function shake(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore()
  win.show()
  const [x, y] = win.getPosition()
  const offsets = [[-12, 0], [12, -6], [-10, 6], [10, 0], [-8, -4], [8, 4], [-5, 0], [5, 2], [0, 0]]
  offsets.forEach(([dx, dy], i) => setTimeout(() => !win.isDestroyed() && win.setPosition(x + dx, y + dy), i * 45))
}

ipcMain.on('shake', (_e, roomId: string) => {
  const win = convWindows.get(CONV_PREFIX + roomId)
  if (win) shake(win)
})
ipcMain.on('attention', (_e, roomId: string) => {
  const win = convWindows.get(CONV_PREFIX + roomId)
  if (win && !win.isFocused()) win.flashFrame(true)
})
ipcMain.on('open-external', (_e, url: string) => {
  if (/^https?:/i.test(url)) void shell.openExternal(url)
})

// Toasts: small frameless windows stacked above the taskbar, bottom-right.
const toasts: BrowserWindow[] = []
ipcMain.on('toast', (_e, req: ToastRequest) => {
  const { workArea } = screen.getPrimaryDisplay()
  const w = 260
  const h = 110
  const win = new BrowserWindow({
    width: w,
    height: h,
    x: workArea.x + workArea.width - w - 12,
    y: workArea.y + workArea.height - (h + 8) * (toasts.length + 1),
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    show: false,
    backgroundColor: '#ffffff',
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false, contextIsolation: true }
  })
  toasts.push(win)
  win.once('ready-to-show', () => win.showInactive())
  win.on('closed', () => toasts.splice(toasts.indexOf(win), 1))
  setTimeout(() => !win.isDestroyed() && win.close(), 6000)
  load(win, 'toast=' + encodeURIComponent(JSON.stringify(req)))
})
ipcMain.on('toast-click', (e, roomId: string) => {
  BrowserWindow.fromWebContents(e.sender)?.close()
  mainWindow?.webContents.send('open-room', roomId)
})

// ---------- automatic updates (installed app only) ----------
// New versions are published as GitHub Releases by .github/workflows/release.yml.
function setupAutoUpdate(): void {
  if (!app.isPackaged) return
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('error', () => { /* offline or no release yet: try again later */ })
  autoUpdater.on('update-downloaded', (info) => {
    void dialog
      .showMessageBox({
        type: 'info',
        title: 'Papote',
        message: `Papote ${info.version} est prête !`,
        detail: 'La nouvelle version s’installera au prochain démarrage. Redémarrer maintenant ?',
        buttons: ['Redémarrer maintenant', 'Plus tard'],
        defaultId: 0,
        cancelId: 1
      })
      .then(({ response }) => {
        if (response === 0) {
          quitting = true
          autoUpdater.quitAndInstall()
        }
      })
  })
  const check = (): void => void autoUpdater.checkForUpdates().catch(() => {})
  check()
  setInterval(check, 4 * 60 * 60 * 1000) // every 4 hours
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => mainWindow?.show())
  app.whenReady().then(() => {
    app.setAppUserModelId('fr.papote.app')
    createMainWindow()
    createTray()
    setupAutoUpdate()
  })
  app.on('before-quit', () => { quitting = true })
  app.on('window-all-closed', () => { /* keep running in the tray */ })
}
