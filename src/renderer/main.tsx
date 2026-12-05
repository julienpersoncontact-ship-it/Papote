import { StrictMode, type JSX } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import type { ToastRequest } from '../shared/ipc'
import { app } from './backend/app'
import { useApp } from './ui/common'
import { Login } from './ui/Login'
import { ContactList } from './ui/ContactList'
import { Toast } from './ui/Toast'
import { Logo } from './ui/Logo'
import { installWindowHooks } from './ui/windows'
import { applyTheme } from './theme'

applyTheme()

function Main(): JSX.Element {
  const s = useApp()
  if (s.phase === 'login') return <Login />
  if (s.phase === 'error') return <Login error={s.error} />
  if (s.phase === 'ready') return <ContactList />
  return (
    <div className="splash">
      <Logo size={72} />
      <p>{s.phase === 'syncing' ? 'Connexion en cours…' : 'Démarrage…'}</p>
    </div>
  )
}

const root = createRoot(document.getElementById('root')!)
const toast = new URLSearchParams(location.hash.slice(1)).get('toast')

if (toast) {
  document.body.classList.add('toast-window')
  root.render(<Toast req={JSON.parse(toast) as ToastRequest} />)
} else {
  installWindowHooks()
  root.render(<StrictMode><Main /></StrictMode>)
  void app.boot()
}
