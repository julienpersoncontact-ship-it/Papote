import { useState, type FormEvent, type JSX } from 'react'
import { app, describeError } from '../backend/app'
import {
  confirmSignup,
  loginWithGoogle,
  loginWithPassword,
  resendSignupCode,
  resetPassword,
  sendPasswordReset,
  signUp
} from '../backend/client'
import { IS_WEB } from '../platform'
import { Logo } from './Logo'

/**
 * login   → e-mail + password (or Google)
 * signup  → new account; then "confirm" with the code received by e-mail
 * forgot  → ask for a reset code; then "reset" with the code + a new password
 */
type Mode = 'login' | 'signup' | 'confirm' | 'forgot' | 'reset'

const MIN_PASSWORD = 8

export function Login({ error }: { error?: string }): JSX.Element {
  const [mode, setMode] = useState<Mode>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | undefined>(error)
  const [info, setInfo] = useState<string>()

  const go = (m: Mode, message?: string): void => {
    setMode(m)
    setErr(undefined)
    setInfo(message)
    setCode('')
    if (m === 'reset' || m === 'signup') setPassword('')
  }

  const run = async (label: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(label)
    setErr(undefined)
    setInfo(undefined)
    try {
      await fn()
    } catch (e) {
      const msg = describeError(e)
      // Account created but never confirmed: offer to type the code right away.
      if (mode === 'login' && /confirme d’abord/i.test(msg)) {
        go('confirm', 'Ton adresse n’est pas encore confirmée : tape le code reçu par e-mail.')
        return
      }
      setErr(msg)
    } finally {
      setBusy(null)
    }
  }

  const google = (): void =>
    void run(IS_WEB ? 'Ouverture de Google…' : 'Termine la connexion dans ton navigateur…', async () => {
      if (await loginWithGoogle()) await app.afterLogin()
    })

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    switch (mode) {
      case 'login':
        void run('Connexion…', async () => {
          await loginWithPassword(email, password)
          await app.afterLogin()
        })
        break
      case 'signup':
        void run('Création du compte…', async () => {
          const ready = await signUp(email, password, name)
          if (ready) await app.afterLogin()
          else go('confirm', `Compte créé ! Un code vient d’être envoyé à ${email.trim()}.`)
        })
        break
      case 'confirm':
        void run('Vérification du code…', async () => {
          await confirmSignup(email, code)
          await app.afterLogin()
        })
        break
      case 'forgot':
        void run('Envoi du code…', async () => {
          await sendPasswordReset(email)
          go('reset', `Si un compte existe pour ${email.trim()}, un code vient d’y être envoyé.`)
        })
        break
      case 'reset':
        void run('Changement du mot de passe…', async () => {
          await resetPassword(email, code, password)
          await app.afterLogin()
        })
        break
    }
  }

  const codeValid = /^\d{6,10}$/.test(code.replace(/\s/g, ''))
  const canSubmit =
    !busy &&
    !!email.trim() &&
    (mode === 'login'
      ? !!password
      : mode === 'signup' || mode === 'reset'
        ? password.length >= MIN_PASSWORD && (mode === 'signup' || codeValid)
        : mode === 'confirm'
          ? codeValid
          : true)

  const titles: Record<Mode, string | null> = {
    login: null,
    signup: 'Créer un compte',
    confirm: 'Confirme ton adresse e-mail',
    forgot: 'Mot de passe oublié',
    reset: 'Nouveau mot de passe'
  }
  const buttons: Record<Mode, string> = {
    login: 'Se connecter',
    signup: 'Créer mon compte',
    confirm: 'Valider',
    forgot: 'Recevoir un code',
    reset: 'Changer le mot de passe'
  }

  return (
    <div className="login">
      <Logo size={88} />
      <h1>Papote</h1>
      <div className="login-form">
        {mode === 'login' && (
          <>
            <button className="google" onClick={google} disabled={!!busy && !busy.includes('navigateur')}>
              <GoogleMark /> Continuer avec Google
            </button>
            <div className="sep">ou</div>
          </>
        )}
        {titles[mode] && <h2 className="login-title">{titles[mode]}</h2>}
        <form onSubmit={submit} className="login-form">
          {mode === 'signup' && (
            <label>
              Ton pseudo
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Julien" autoFocus />
            </label>
          )}
          <label>
            Adresse e-mail
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="toi@exemple.fr"
              autoComplete="email"
              readOnly={mode === 'confirm' || mode === 'reset'}
            />
          </label>
          {(mode === 'confirm' || mode === 'reset') && (
            <label>
              Code reçu par e-mail
              <input
                className="code-input"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                maxLength={12}
                autoFocus
              />
            </label>
          )}
          {(mode === 'login' || mode === 'signup' || mode === 'reset') && (
            <label>
              {mode === 'reset' ? 'Nouveau mot de passe' : 'Mot de passe'}
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
              {mode !== 'login' && <span className="hint">Au moins {MIN_PASSWORD} caractères.</span>}
            </label>
          )}
          <button type="submit" disabled={!canSubmit}>{buttons[mode]}</button>
        </form>

        <div className="login-switch">
          {mode === 'login' && (
            <>
              <button className="link" onClick={() => go('forgot')}>Mot de passe oublié ?</button>
              <br />
              Pas encore de compte ? <button className="link" onClick={() => go('signup')}>Inscris-toi</button>
            </>
          )}
          {mode === 'signup' && (
            <>Déjà un compte ? <button className="link" onClick={() => go('login')}>Connecte-toi</button></>
          )}
          {mode === 'confirm' && (
            <>
              Pas reçu ? Regarde dans les spams, ou{' '}
              <button
                className="link"
                disabled={!!busy}
                onClick={() => void run('Envoi…', async () => { await resendSignupCode(email); setInfo('Nouveau code envoyé.') })}
              >
                renvoie un code
              </button>
              <br />
              <button className="link" onClick={() => go('login')}>Retour</button>
            </>
          )}
          {mode === 'forgot' && <button className="link" onClick={() => go('login')}>Retour</button>}
          {mode === 'reset' && (
            <>
              Pas reçu ? <button className="link" onClick={() => go('forgot')}>Redemander un code</button>
              <br />
              <button className="link" onClick={() => go('login')}>Retour</button>
            </>
          )}
        </div>
      </div>
      {busy && (
        <p className="muted">
          {busy} {busy.includes('navigateur') && <button className="link" onClick={() => setBusy(null)}>annuler</button>}
        </p>
      )}
      {info && <p className="info">{info}</p>}
      {err && <p className="error">{err}</p>}
    </div>
  )
}

function GoogleMark(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.9 6.2C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z" />
      <path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C1 16.5 0 20.1 0 24s1 7.5 2.6 10.8l7.9-6.2z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.9l-7.9 6.2C6.6 42.6 14.6 48 24 48z" />
    </svg>
  )
}
