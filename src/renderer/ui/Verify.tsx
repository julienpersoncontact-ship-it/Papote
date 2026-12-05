import { useState, type JSX } from 'react'
import { app, describeError } from '../backend/app'
import { useApp } from './common'

/** Encryption panel shown above the contact list until this computer can read messages. */
export function Verify(): JSX.Element | null {
  const s = useApp()
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string>()
  const [confirmReset, setConfirmReset] = useState(false)
  const [copied, setCopied] = useState(false)

  const run = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setErr(undefined)
    try {
      await fn()
    } catch (e) {
      setErr(describeError(e))
    } finally {
      setBusy(false)
    }
  }

  if (s.newRecoveryKey) {
    return (
      <div className="panel">
        <h3>🔑 Ta clé de récupération</h3>
        <p>
          Tes messages sont chiffrés : personne d’autre que toi et tes contacts ne peut les lire, pas même le serveur.
          Note cette clé sur papier ou dans un gestionnaire de mots de passe. <b>Sans elle, impossible de relire tes messages sur un autre ordinateur.</b>
        </p>
        <code className="recovery-key">{s.newRecoveryKey}</code>
        <div className="row">
          <button onClick={() => { void navigator.clipboard.writeText(s.newRecoveryKey!); setCopied(true) }}>{copied ? 'Copiée ✓' : 'Copier'}</button>
          <button onClick={() => app.dismissRecoveryKey()}>Je l’ai notée</button>
        </div>
      </div>
    )
  }

  if (s.crypto.kind === 'new-account') {
    return (
      <div className="panel">
        <h3>Préparation du chiffrement…</h3>
        <p>Papote crée tes clés secrètes.</p>
      </div>
    )
  }

  if (s.crypto.kind === 'failed') {
    return (
      <div className="panel">
        <h3>Le chiffrement n’a pas pu être activé</h3>
        <p className="error">{s.crypto.error}</p>
        <button disabled={busy} onClick={() => void run(() => app.checkCrypto())}>Réessayer</button>
      </div>
    )
  }

  if (s.crypto.kind === 'unverified') {
    if (confirmReset) {
      return (
        <div className="panel">
          <h3>Créer de nouvelles clés ?</h3>
          <p>
            Tes anciens messages deviendront illisibles <b>sur tous tes ordinateurs</b>. Tes contacts pourront continuer à t’écrire normalement.
          </p>
          <div className="row">
            <button className="danger-btn" disabled={busy} onClick={() => void run(() => app.resetEncryption())}>Oui, nouvelles clés</button>
            <button className="secondary" onClick={() => setConfirmReset(false)}>Annuler</button>
          </div>
          {err && <p className="error">{err}</p>}
        </div>
      )
    }
    return (
      <form className="panel" onSubmit={(e) => { e.preventDefault(); void run(() => app.verifyWithRecoveryKey(key)) }}>
        <h3>🔒 Déverrouille cet ordinateur</h3>
        <p>Pour lire et envoyer des messages chiffrés ici, tape la clé de récupération que tu as notée.</p>
        {s.crypto.hasBackup ? (
          <>
            <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="XXXXX-XXXXX-XXXXX-…" autoFocus />
            <button type="submit" disabled={busy || !key.trim()}>Déverrouiller</button>
          </>
        ) : (
          <p className="error">Aucune sauvegarde de clé n’existe pour ce compte.</p>
        )}
        <div className="row">
          <button type="button" className="link" onClick={() => setConfirmReset(true)}>J’ai perdu ma clé</button>
          <button type="button" className="link" onClick={() => app.skipVerification()}>Plus tard</button>
        </div>
        {err && <p className="error">{err}</p>}
      </form>
    )
  }

  return null
}
