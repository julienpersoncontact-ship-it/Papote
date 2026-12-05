import { useRef, useState, type JSX } from 'react'
import { useSwipe } from './gestures'
import { app, describeError } from '../backend/app'
import { SELECTABLE, STATUS_LABELS, type Status } from '../logic/status'
import { Avatar, useApp } from './common'
import { getTheme, setTheme, type Theme } from '../theme'

/** "Mon profil": picture, nickname, personal message, status, sign out. */
export function ProfileSheet({ onClose }: { onClose(): void }): JSX.Element {
  const s = useApp()
  const me = s.me!
  const [name, setName] = useState(me.name)
  const [pm, setPm] = useState(me.personalMessage)
  const [status, setStatus] = useState<Status>(me.status)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string>()
  const [saved, setSaved] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  useSwipe(sheetRef, 'down', onClose)

  const run = async (label: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(label)
    setErr(undefined)
    setSaved(false)
    try {
      await fn()
    } catch (e) {
      setErr(describeError(e))
    } finally {
      setBusy(null)
    }
  }

  const save = (): void =>
    void run('Enregistrement…', async () => {
      const n = name.trim()
      if (!n) throw new Error('Ton pseudo ne peut pas être vide.')
      if (n !== me.name) await app.setDisplayName(n)
      if (pm.trim() !== me.personalMessage) await app.setPersonalMessage(pm.trim())
      if (status !== me.status) await app.setStatus(status)
      setSaved(true)
    })

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div ref={sheetRef} className="sheet" role="dialog" aria-label="Mon profil" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          <h2>Mon profil</h2>
          <button className="link sheet-close" onClick={onClose} aria-label="Fermer">Fermer</button>
        </div>

        <div className="sheet-avatar">
          <Avatar src={me.avatarUrl} name={name || me.name} status={status} size={96} />
          <button className="secondary" disabled={!!busy} onClick={() => fileRef.current?.click()}>Changer la photo</button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void run('Envoi de la photo…', () => app.setAvatar(f))
            }}
          />
        </div>

        <label>
          Pseudo
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Message perso
          <input value={pm} maxLength={130} placeholder="Ce que tes contacts verront sous ton nom" onChange={(e) => setPm(e.target.value)} />
        </label>
        <label>
          Statut
          <select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
            {SELECTABLE.map((st) => (
              <option key={st} value={st}>{st === 'offline' ? 'Apparaître hors ligne' : STATUS_LABELS[st]}</option>
            ))}
          </select>
        </label>
        <p className="muted sheet-email">Ton adresse pour être ajouté : <b>{me.email}</b></p>

        <button disabled={!!busy} onClick={save}>{busy ?? 'Enregistrer'}</button>
        {saved && <p className="info">C’est enregistré ✓</p>}
        {err && <p className="error">{err}</p>}

        <Appearance />

        <Security />

        <div className="sheet-foot">
          <button className="link danger-link" onClick={() => void app.logout()}>Se déconnecter</button>
        </div>
      </div>
    </div>
  )
}

/** 🔒 Encryption: one safety code per contact, to compare together (by phone, in person). */
function Security(): JSX.Element {
  const s = useApp()
  const [codes, setCodes] = useState<Record<string, string>>({})
  const verified = s.crypto.kind === 'verified'

  const show = (roomId: string): void => {
    if (codes[roomId]) {
      setCodes(({ [roomId]: _, ...rest }) => rest)
      return
    }
    void app.safetyCode(roomId).then((c) => setCodes((v) => ({ ...v, [roomId]: c ?? 'Indisponible pour le moment' })))
  }

  return (
    <section className="sheet-security">
      <h3>🔒 Chiffrement</h3>
      <p className="muted">
        {verified
          ? 'Tes messages sont chiffrés de bout en bout : seuls toi et ton contact peuvent les lire. Pour en être sûr, comparez ensemble votre code de sécurité.'
          : 'Cet appareil n’est pas encore déverrouillé : les codes de sécurité s’afficheront ensuite.'}
      </p>
      {verified &&
        s.contacts.map((c) => (
          <div key={c.roomId} className="safety-row">
            <span className="safety-name">{c.name}</span>
            <button className="link" onClick={() => show(c.roomId)}>{codes[c.roomId] ? 'Masquer' : 'Code de sécurité'}</button>
            {codes[c.roomId] && <code className="safety-code">{codes[c.roomId]}</code>}
          </div>
        ))}
      {verified && s.contacts.length === 0 && <p className="muted">Ajoute un contact pour voir votre code.</p>}
    </section>
  )
}

const THEMES: Array<{ id: Theme; label: string; icon: string }> = [
  { id: 'light', label: 'Clair', icon: '☀️' },
  { id: 'dark', label: 'Sombre', icon: '🌙' },
  { id: 'system', label: 'Système', icon: '⚙️' }
]

/** Light / dark / system, applied at once and remembered on this device. */
function Appearance(): JSX.Element {
  const [theme, setLocal] = useState<Theme>(getTheme())
  return (
    <section className="sheet-security">
      <h3>Apparence</h3>
      <div className="segmented" role="radiogroup" aria-label="Apparence">
        {THEMES.map((t) => (
          <button
            key={t.id}
            role="radio"
            aria-checked={theme === t.id}
            className={`seg ${theme === t.id ? 'on' : ''}`}
            onClick={() => {
              setTheme(t.id)
              setLocal(t.id)
            }}
          >
            <span aria-hidden="true">{t.icon}</span> {t.label}
          </button>
        ))}
      </div>
      {theme === 'system' && <p className="muted">Papote suit le réglage clair ou sombre de ton appareil.</p>}
    </section>
  )
}
