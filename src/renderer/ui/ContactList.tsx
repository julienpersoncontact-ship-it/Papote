import { useRef, useState, type JSX } from 'react'
import { app, describeError } from '../backend/app'
import { IS_WEB } from '../platform'
import { groupContacts, isEmail, OTHER_GROUP, type Contact } from '../logic/contacts'
import { SELECTABLE, STATUS_LABELS, type Status } from '../logic/status'
import { Avatar, RichText, StatusDot, useApp } from './common'
import { Logo } from './Logo'
import { Verify } from './Verify'
import { ProfileSheet } from './Profile'

export function ContactList(): JSX.Element {
  const s = useApp()
  const me = s.me!
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [menu, setMenu] = useState<{ contact: Contact; x: number; y: number } | null>(null)
  const [adding, setAdding] = useState(false)
  const [profile, setProfile] = useState(false)
  const [filter, setFilter] = useState('')
  const groups = groupContacts(
    s.contacts.filter((c) => !filter || (c.name + ' ' + c.email).toLowerCase().includes(filter.toLowerCase())),
    s.groups
  )

  return (
    <div className="contact-window" onClick={() => setMenu(null)}>
      <Header />
      <div className="toolbar">
        <input className="search" placeholder="Rechercher un contact…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button className="icon-btn" title="Ajouter un contact" onClick={() => setAdding((v) => !v)}>＋</button>
        <button className="icon-btn" title="Mon profil" aria-label="Mon profil" onClick={() => setProfile(true)}>☰</button>
      </div>
      {adding && <AddContact onDone={() => setAdding(false)} />}
      <Verify />
      <div className="contacts">
        {s.requests.length > 0 && (
          <div className="group">
            <div className="group-title">Demandes de contact ({s.requests.length})</div>
            {s.requests.map((r) => (
              <div key={r.roomId} className="request">
                <span><b>{r.name}</b> ({r.email}) veut t’ajouter à ses contacts.</span>
                <div className="row">
                  <button onClick={() => void app.acceptRequest(r)}>Accepter</button>
                  <button className="secondary" onClick={() => void app.declineRequest(r)}>Refuser</button>
                </div>
              </div>
            ))}
          </div>
        )}
        {groups.map((g) => (
          <div key={g.name} className="group">
            <div className="group-title" onClick={() => setCollapsed({ ...collapsed, [g.name]: !collapsed[g.name] })}>
              <span className="chevron">{collapsed[g.name] ? '▸' : '▾'}</span> {g.name} ({g.online}/{g.contacts.length})
            </div>
            {!collapsed[g.name] &&
              g.contacts.map((c) => (
                <div
                  key={c.userId}
                  className={`contact ${c.status === 'offline' ? 'is-offline' : ''}`}
                  onDoubleClick={() => app.openConversation(c.roomId, true)}
                  onClick={IS_WEB ? () => app.openConversation(c.roomId, true) : undefined}
                  onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ contact: c, x: e.clientX, y: e.clientY }) }}
                  title={`${c.email} — ${STATUS_LABELS[c.status]}`}
                >
                  <StatusDot status={c.status} />
                  <span className="contact-text">
                    <span className="contact-name">{c.name}</span>
                    <span className="contact-sub">
                      <span className={`contact-status st-${c.status}`}>{IS_WEB ? STATUS_LABELS[c.status] : `(${STATUS_LABELS[c.status]})`}</span>
                      {c.personalMessage && <span className="contact-pm">– <RichText text={c.personalMessage} /></span>}
                    </span>
                  </span>
                  {c.unread > 0 && <span className="badge">{c.unread}</span>}
                </div>
              ))}
          </div>
        ))}
        {s.contacts.length === 0 && s.requests.length === 0 && (
          <p className="muted center">Aucun contact pour l’instant. Clique sur ＋ pour en ajouter un.</p>
        )}
      </div>
      {profile && <ProfileSheet onClose={() => setProfile(false)} />}
      {menu && <ContactMenu {...menu} groups={(s.groups?.groups ?? []).map((g) => g.name)} onClose={() => setMenu(null)} />}
      <footer className="footer">
        <Logo size={18} /> Papote · <button className="link" onClick={() => void app.logout()}>Se déconnecter</button>
      </footer>
    </div>
  )
}

function Header(): JSX.Element {
  const s = useApp()
  const me = s.me!
  const [editName, setEditName] = useState(false)
  const [pm, setPm] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  return (
    <header className="me">
      <button className="avatar-btn" title="Changer d’image" onClick={() => fileRef.current?.click()}>
        <Avatar src={me.avatarUrl} name={me.name} status={me.status} size={56} />
      </button>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void app.setAvatar(f).catch((x) => alert(describeError(x))); e.target.value = '' }} />
      <div className="me-info">
        {editName ? (
          <input
            className="inline-edit"
            defaultValue={me.name}
            autoFocus
            onBlur={(e) => { setEditName(false); if (e.target.value.trim() && e.target.value !== me.name) void app.setDisplayName(e.target.value.trim()) }}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        ) : (
          <div className="me-name" onClick={() => setEditName(true)} title="Modifier ton pseudo">{me.name}</div>
        )}
        <select className="status-select" value={me.status} onChange={(e) => void app.setStatus(e.target.value as Status)}>
          {SELECTABLE.map((st) => (
            <option key={st} value={st}>{st === 'offline' ? 'Apparaître hors ligne' : STATUS_LABELS[st]}</option>
          ))}
        </select>
        {pm !== null ? (
          <input
            className="inline-edit"
            value={pm}
            maxLength={130}
            autoFocus
            onChange={(e) => setPm(e.target.value)}
            onBlur={() => { void app.setPersonalMessage(pm.trim()); setPm(null) }}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        ) : (
          <div className={`me-pm ${me.personalMessage ? '' : 'placeholder'}`} onClick={() => setPm(me.personalMessage)}>
            {me.personalMessage ? <RichText text={me.personalMessage} /> : '<Tape ton message perso>'}
          </div>
        )}
      </div>
    </header>
  )
}

function AddContact({ onDone }: { onDone(): void }): JSX.Element {
  const [id, setId] = useState('')
  const [err, setErr] = useState<string>()
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="panel"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!isEmail(id)) return setErr('Tape l’adresse e-mail de ton contact.')
        setBusy(true)
        try {
          const roomId = await app.addContact(id.trim())
          onDone()
          app.openConversation(roomId, true)
        } catch (x) {
          setErr(describeError(x))
        } finally {
          setBusy(false)
        }
      }}
    >
      <label>
        Ajouter un contact (son adresse e-mail Papote)
        <input type="email" value={id} onChange={(e) => { setId(e.target.value); setErr(undefined) }} placeholder="ami@exemple.fr" autoFocus />
      </label>
      <div className="row">
        <button type="submit" disabled={busy || !id}>Ajouter</button>
        <button type="button" className="secondary" onClick={onDone}>Annuler</button>
      </div>
      {err && <p className="error">{err}</p>}
    </form>
  )
}

function ContactMenu({ contact, x, y, groups, onClose }: { contact: Contact; x: number; y: number; groups: string[]; onClose(): void }): JSX.Element {
  const act = (fn: () => void) => () => { fn(); onClose() }
  // window.prompt() isn't available in Electron, so the new group name is typed inline.
  const [newGroup, setNewGroup] = useState<string | null>(null)
  return (
    <div className="menu" style={{ left: x, top: y }} onClick={(e) => e.stopPropagation()}>
      <button onClick={act(() => app.openConversation(contact.roomId, true))}>Envoyer un message</button>
      <div className="menu-sep" />
      {groups.map((g) => (
        <button key={g} onClick={act(() => void app.moveContact(contact.userId, g))}>Déplacer vers « {g} »</button>
      ))}
      {newGroup === null ? (
        <button onClick={() => setNewGroup('')}>Nouveau groupe…</button>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); if (newGroup.trim()) void app.moveContact(contact.userId, newGroup.trim()); onClose() }}>
          <input className="menu-input" placeholder="Nom du groupe" value={newGroup} autoFocus onChange={(e) => setNewGroup(e.target.value)} />
        </form>
      )}
      <button onClick={act(() => void app.moveContact(contact.userId, null))}>Retirer du groupe ({OTHER_GROUP})</button>
      <div className="menu-sep" />
      <button className="danger" onClick={act(() => { if (confirm(`Supprimer ${contact.name} de tes contacts ? La conversation sera effacée pour vous deux.`)) void app.removeContact(contact) })}>
        Supprimer le contact
      </button>
    </div>
  )
}
