import { useEffect, useState, useSyncExternalStore, type JSX } from 'react'
import { app, type State } from '../backend/app'
import { tokenize } from '../logic/emoticons'
import { STATUS_LABELS, type Status } from '../logic/status'
import { Emoticon } from './Emoticon'

export function useApp(): State {
  return useSyncExternalStore(app.subscribe, app.get)
}

export function RichText({ text }: { text: string }): JSX.Element {
  return (
    <>
      {tokenize(text).map((t, i) =>
        t.type === 'emo' ? <Emoticon key={i} id={t.id} code={t.code} /> : <Linkified key={i} text={t.text} />
      )}
    </>
  )
}

function Linkified({ text }: { text: string }): JSX.Element {
  const parts = text.split(/(https?:\/\/[^\s<]+)/g)
  return (
    <>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} onClick={(e) => { e.preventDefault(); window.papote.openExternal(p) }}>{p}</a>
        ) : (
          p
        )
      )}
    </>
  )
}

export function StatusDot({ status, size = 12 }: { status: Status; size?: number }): JSX.Element {
  return <span className={`dot dot-${status}`} style={{ width: size, height: size }} title={STATUS_LABELS[status]} />
}

export function Avatar({ src, name, status, size = 48 }: { src?: string; name: string; status?: Status; size?: number }): JSX.Element {
  // Falls back to the initial when the picture can't be loaded.
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [src])
  const url = src && !broken ? src : null
  const initial = (name.replace(/^@/, '')[0] ?? '?').toUpperCase()
  return (
    <span className={`avatar ${status ? 'ring-' + status : ''}`} style={{ width: size, height: size }}>
      {url ? <img src={url} alt="" onError={() => setBroken(true)} /> : <span className="avatar-initial" style={{ fontSize: size * 0.45 }}>{initial}</span>}
    </span>
  )
}
