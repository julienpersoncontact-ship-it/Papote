import { useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react'
import { app, describeError, type MessageView } from '../backend/app'
import { attachmentUrl } from '../backend/media'
import { IS_WEB } from '../platform'
import { pickerCodes } from '../logic/emoticons'
import { STATUS_LABELS } from '../logic/status'
import { Avatar, RichText, StatusDot, useApp } from './common'
import { Emoticon } from './Emoticon'
import { GifPicker } from './GifPicker'

export function ConversationWindow({ roomId, win, onBack }: { roomId: string; win: Window; onBack?: () => void }): JSX.Element {
  const s = useApp()
  const contact = s.contacts.find((c) => c.roomId === roomId)
  const version = s.roomVersion[roomId] ?? 0
  const messages = useMemo(() => [...app.messages(roomId)], [roomId, version])
  const locked = s.crypto.kind !== 'verified'
  const [safety, setSafety] = useState<string | null>(null)
  const typing = s.typing[roomId] ?? []
  const [text, setText] = useState('')
  const [picker, setPicker] = useState<'smileys' | 'gif' | null>(null)
  const [notice, setNotice] = useState<string>()
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const typingTimer = useRef<number>(0)
  const atBottom = useRef(true)

  const title = contact ? `${contact.name} – Conversation` : 'Conversation'
  useEffect(() => { win.document.title = title }, [title, win])

  // Mobile: the message box grows with the text (up to ~5 lines), like messaging apps.
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!IS_WEB || !el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`
  }, [text])

  // Keep the view pinned to the newest message unless the user scrolled up.
  useLayoutEffect(() => {
    const el = listRef.current
    if (el && atBottom.current) el.scrollTop = el.scrollHeight
  }, [messages.length, typing.length])

  useEffect(() => {
    const onFocus = (): void => app.markRead(roomId)
    win.addEventListener('focus', onFocus)
    if (win.document.hasFocus()) onFocus()
    return () => win.removeEventListener('focus', onFocus)
  }, [roomId, win, version])

  const flash = (msg: string): void => {
    setNotice(msg)
    win.setTimeout(() => setNotice(undefined), 4000)
  }

  const send = (): void => {
    if (locked || !text.trim()) return
    app.sendText(roomId, text)
    setText('')
    win.clearTimeout(typingTimer.current)
    typingTimer.current = 0
  }

  const onType = (v: string): void => {
    setText(v)
    if (!typingTimer.current) app.typing(roomId, true)
    win.clearTimeout(typingTimer.current)
    typingTimer.current = win.setTimeout(() => { app.typing(roomId, false); typingTimer.current = 0 }, 4000)
  }

  const nudge = (): void => {
    if (locked) return
    if (!app.sendNudge(roomId)) flash(`Patiente encore ${Math.ceil(app.nudgeCooldown(roomId) / 1000)} s avant le prochain wizz.`)
  }

  const sendFiles = async (files: FileList | File[]): Promise<void> => {
    if (locked) return
    for (const f of Array.from(files)) {
      try {
        flash(`Envoi de ${f.name}…`)
        await app.sendFile(roomId, f)
        setNotice(undefined)
      } catch (e) {
        flash(`Échec de l’envoi de ${f.name} : ${describeError(e)}`)
      }
    }
  }

  const insertEmoticon = (code: string): void => {
    const el = inputRef.current
    const start = el?.selectionStart ?? text.length
    const next = text.slice(0, start) + code + ' ' + text.slice(el?.selectionEnd ?? start)
    setText(next)
    setPicker(null)
    el?.focus()
  }

  return (
    <div
      className="conv"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files.length) void sendFiles(e.dataTransfer.files) }}
    >
      <header className="conv-header">
        {onBack && <button className="back-btn" onClick={onBack} aria-label="Retour aux contacts">‹</button>}
        {contact && <Avatar src={contact.avatarUrl} name={contact.name} status={contact.status} size={40} />}
        <div>
          <div className="conv-to">
            À : <b>{contact?.name ?? '…'}</b> {contact && <span className="muted">&lt;{contact.email}&gt;</span>}
          </div>
          {contact && (
            <div className="conv-sub">
              <StatusDot status={contact.status} size={9} /> {STATUS_LABELS[contact.status]}
              {contact.personalMessage && <> · <RichText text={contact.personalMessage} /></>}
            </div>
          )}
        </div>
        <button
          className="lock"
          title="Conversation chiffrée de bout en bout. Clique pour voir le code de sécurité."
          onClick={() => void app.safetyCode(roomId).then((c) => setSafety((v) => (v ? null : c ?? 'Indisponible tant que cet ordinateur n’est pas déverrouillé.')))}
        >
          🔒
        </button>
      </header>
      {safety && (
        <div className="safety" onClick={() => setSafety(null)}>
          Code de sécurité : <b>{safety}</b>
          <br />
          <span className="muted">Ton contact voit le même code ? Alors personne ne peut lire vos messages.</span>
        </div>
      )}

      <div
        className="messages"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
          if (el.scrollTop === 0) {
            const prev = el.scrollHeight
            void app.loadOlder(roomId).then(() => { el.scrollTop = el.scrollHeight - prev })
          }
        }}
      >
        {messages.map((m, i) => (
          <Message key={m.id} m={m} showHeader={i === 0 || messages[i - 1].senderId !== m.senderId || messages[i - 1].kind === 'nudge'} />
        ))}
      </div>

      <div className="typing">{typing.length > 0 && `${typing.join(', ')} ${typing.length > 1 ? 'sont' : 'est'} en train d’écrire…`}</div>

      {locked && <div className="locked">🔒 {IS_WEB ? 'Déverrouille cet appareil (retourne à la liste de contacts) pour lire et envoyer des messages.' : 'Déverrouille cet ordinateur (fenêtre principale) pour lire et envoyer des messages.'}</div>}
      <div className={`composer ${locked ? 'is-locked' : ''}`}>
        <div className="composer-tools">
          <button className="tool" title="Émoticônes" onClick={() => setPicker((v) => (v === 'smileys' ? null : 'smileys'))}><Emoticon id="smile" size={18} /></button>
          <button className="tool gif-btn" title="Envoyer un GIF" onClick={() => setPicker((v) => (v === 'gif' ? null : 'gif'))}>GIF</button>
          <button className="tool wizz" title="Envoyer un wizz" onClick={nudge}>Wizz</button>
          <button className="tool" title="Envoyer un fichier ou une image" onClick={() => fileRef.current?.click()}>📎</button>
          <input ref={fileRef} type="file" multiple hidden onChange={(e) => { if (e.target.files) void sendFiles(e.target.files); e.target.value = '' }} />
        </div>
        {picker === 'gif' && (
          <GifPicker
            onPick={(g) => {
              if (locked) return
              app.sendGif(roomId, g)
              setPicker(null)
            }}
          />
        )}
        {picker === 'smileys' && (
          <div className="picker">
            {pickerCodes().map((p) => (
              <button key={p.id} title={p.code} onClick={() => insertEmoticon(p.code)}><Emoticon id={p.id} code={p.code} size={22} /></button>
            ))}
          </div>
        )}
        <div className="composer-row">
          <textarea
            ref={inputRef}
            disabled={locked}
            value={text}
            rows={1}
            placeholder={IS_WEB ? 'Message…' : undefined}
            enterKeyHint="send"
            autoFocus={!IS_WEB}
            onChange={(e) => onType(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files)
              if (files.length) {
                e.preventDefault()
                void sendFiles(files)
              }
            }}
          />
          <button className="send" onClick={send} disabled={locked || !text.trim()} aria-label="Envoyer">{IS_WEB ? '➤' : 'Envoyer'}</button>
        </div>
        {notice && <div className="notice">{notice}</div>}
      </div>
    </div>
  )
}

function Message({ m, showHeader }: { m: MessageView; showHeader: boolean }): JSX.Element {
  const time = new Date(m.ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  if (m.kind === 'nudge') {
    return (
      <div className="msg-nudge">
        <hr /> {m.mine ? 'Tu as envoyé un wizz !' : `${m.senderName} t’a envoyé un wizz !`} <span className="time">{time}</span> <hr />
      </div>
    )
  }
  return (
    <div className={`msg ${m.mine ? 'mine' : ''} ${m.pending ? 'pending' : ''} ${m.failed ? 'failed' : ''}`}>
      {showHeader && <div className="msg-head">{m.senderName} dit :</div>}
      <div className="msg-body" title={time}>
        {m.kind === 'emote' && <i>* {m.senderName} <RichText text={m.body} /></i>}
        {m.kind === 'text' && <RichText text={m.body} />}
        {m.kind === 'undecryptable' && <span className="muted">🔒 {m.body}</span>}
        {m.kind === 'image' && <ImageView m={m} />}
        {m.kind === 'file' && <FileView m={m} />}
        {m.kind === 'gif' && m.gif && (
          <img className="msg-gif" src={m.gif.url} alt={m.body} title={m.body} width={m.gif.w} height={m.gif.h} loading="lazy" />
        )}
        {m.failed && <span className="error"> (non envoyé)</span>}
      </div>
    </div>
  )
}

function useMedia(m: MessageView): string | null {
  const [url, setUrl] = useState<string | null>(null)
  const path = m.media?.path
  useEffect(() => {
    if (!path || !m.media || m.pending) return
    let live = true
    attachmentUrl(path, m.media.file, m.media.mimetype).then((u) => live && setUrl(u), () => {})
    return () => { live = false }
  }, [path, m.pending])
  return url
}

function ImageView({ m }: { m: MessageView }): JSX.Element {
  const url = useMedia(m)
  if (!url) return <span className="muted">Chargement de l’image…</span>
  return <img className="msg-image" src={url} alt={m.body} onClick={() => saveBlob(url, m.body)} title="Cliquer pour enregistrer" />
}

function FileView({ m }: { m: MessageView }): JSX.Element {
  const url = useMedia(m)
  const size = m.media?.size ? ` (${formatSize(m.media.size)})` : ''
  return (
    <span className="file">
      📄 {m.body}{size} {url ? <button className="link" onClick={() => saveBlob(url, m.body)}>Enregistrer</button> : <span className="muted">…</span>}
    </span>
  )
}

function saveBlob(url: string, name: string): void {
  const a = window.document.createElement('a')
  a.href = url
  a.download = name
  a.click()
}

function formatSize(n: number): string {
  return n < 1024 ? `${n} o` : n < 1048576 ? `${(n / 1024).toFixed(0)} Ko` : `${(n / 1048576).toFixed(1)} Mo`
}
