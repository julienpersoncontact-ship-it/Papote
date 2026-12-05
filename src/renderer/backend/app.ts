import type { RealtimeChannel } from '@supabase/supabase-js'
import type { StoredIdentity } from '../../shared/ipc'
import { isConfigured } from '../config'
import { IS_WEB, papote } from '../platform'
import { playSound } from '../sounds'
import { encryptAttachment, type EncryptedFile } from '../logic/attachment'
import { moveToGroup, type Contact, type GroupsContent } from '../logic/contacts'
import { NudgeLimiter } from '../logic/nudge'
import { effectiveStatus, HEARTBEAT_MS, isStatus, type Status } from '../logic/status'
import { describeError, sb, store } from './client'
import * as e2ee from './e2ee'
import { ATTACHMENTS, AVATARS, avatarUrl } from './media'

export type Phase = 'starting' | 'login' | 'syncing' | 'ready' | 'error'

export interface Me {
  userId: string
  email: string
  name: string
  avatarUrl?: string
  status: Status
  personalMessage: string
}

export interface ContactRequest {
  roomId: string
  userId: string
  name: string
  email: string
}

/** Encryption state of this computer. */
export type CryptoSetup =
  | { kind: 'checking' }
  | { kind: 'verified' }
  | { kind: 'unverified'; hasBackup: boolean } // the account has keys; this computer doesn't have them yet
  | { kind: 'new-account' } // creating the account's first keys
  | { kind: 'skipped' }
  | { kind: 'failed'; error: string }

export type MessageKind = 'text' | 'emote' | 'nudge' | 'image' | 'file' | 'gif' | 'undecryptable'

export interface MessageView {
  id: string
  senderId: string
  senderName: string
  mine: boolean
  ts: number
  kind: MessageKind
  body: string
  pending: boolean
  failed: boolean
  media?: { path: string; file: Omit<EncryptedFile, 'url'>; mimetype?: string; size?: number; w?: number; h?: number }
  gif?: { url: string; w: number; h: number }
}

export interface State {
  phase: Phase
  error?: string
  me?: Me
  contacts: Contact[]
  groups?: GroupsContent
  requests: ContactRequest[]
  crypto: CryptoSetup
  /** Recovery key to show once, after the keys are created. */
  newRecoveryKey?: string
  /** Bumped whenever a conversation's messages change. */
  roomVersion: Record<string, number>
  typing: Record<string, string[]>
}

const initial: State = {
  phase: 'starting',
  contacts: [],
  requests: [],
  crypto: { kind: 'checking' },
  roomVersion: {},
  typing: {}
}

// ---------- database rows ----------
interface ProfileRow {
  id: string
  email: string
  display_name: string
  avatar_path: string | null
  status: string
  personal_message: string
  last_seen: string
  current_key_id: string | null
}
interface MemberRow {
  conversation_id: string
  user_id: string
  state: 'invited' | 'joined'
}
interface MessageRow {
  id: string
  conversation_id: string
  sender_id: string
  sender_key_id: string
  recipient_key_id: string
  iv: string
  ciphertext: string
  created_at: string
}
interface Conversation {
  messages: MessageView[]
  loading?: Promise<void>
  loaded: boolean
  hasMore: boolean
}

type Result<T> = PromiseLike<{ data: T | null; error: unknown }>

async function one<T>(p: Result<T>): Promise<T> {
  const { data, error } = await p
  if (error) throw error
  if (data === null || data === undefined) throw new Error('Introuvable')
  return data
}
async function many<T>(p: Result<T[]>): Promise<T[]> {
  const { data, error } = await p
  if (error) throw error
  return data ?? []
}
async function run(p: PromiseLike<{ error: unknown }>): Promise<void> {
  const { error } = await p
  if (error) throw error
}

const PAGE = 30
type Listener = () => void

class PapoteApp {
  private state: State = initial
  private listeners = new Set<Listener>()
  private userId: string | null = null
  private identity: StoredIdentity | null = null
  private keyBackup: e2ee.KeyBackup | null = null
  /** Unlock secret kept in the account (user_private.auto_key): every device unlocks on its own. */
  private autoKey: string | null = null
  private profiles = new Map<string, ProfileRow>()
  private members: MemberRow[] = []
  private unread = new Map<string, number>()
  private conversations = new Map<string, Conversation>()
  private publicKeys = new Map<string, Promise<JsonWebKey>>()
  private convKeys = new Map<string, Promise<CryptoKey>>()
  private db: RealtimeChannel | null = null
  private dbSubscribedOnce = false
  private typingChannels = new Map<string, RealtimeChannel>()
  private typingTimers = new Map<string, number>()
  private timers: number[] = []
  private reloadTimer = 0
  private readyAt = 0
  private nudges = new NudgeLimiter()
  private lastMarked = new Map<string, number>()
  private wasOnline = new Map<string, boolean>()
  /** Hooks set by the UI layer: open (or focus) a conversation window. */
  openConversation: (roomId: string, focus: boolean) => void = () => {}
  isConversationOpen: (roomId: string) => boolean = () => false
  isConversationFocused: (roomId: string) => boolean = () => false

  // ---------- store ----------
  get = (): State => this.state
  subscribe = (l: Listener): (() => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }
  private set(patch: Partial<State>): void {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((l) => l())
  }
  private bump(roomId: string): void {
    this.set({ roomVersion: { ...this.state.roomVersion, [roomId]: (this.state.roomVersion[roomId] ?? 0) + 1 } })
  }

  // ---------- lifecycle ----------
  async boot(): Promise<void> {
    if (!isConfigured()) {
      this.set({ phase: 'error', error: 'Papote n’est pas encore relié à Supabase : remplis le fichier src/renderer/config.ts.' })
      return
    }
    try {
      await store.load()
      sb().auth.onAuthStateChange((event) => {
        // Session lost elsewhere (password changed, account deleted…): back to the login screen.
        if (event === 'SIGNED_OUT' && this.userId) setTimeout(() => void this.stop(), 0)
      })
      const { data } = await sb().auth.getSession()
      // Web: back from Google. Tidy the address bar and show a refusal, if any.
      const back = IS_WEB ? new URLSearchParams(location.search) : null
      const refusal = back?.get('error_description') ?? back?.get('error')
      if (back && (back.has('code') || refusal)) history.replaceState(null, '', location.pathname + location.hash)
      if (data.session) await this.start(data.session.user.id)
      else if (refusal) this.set({ phase: 'error', error: `Connexion Google refusée : ${refusal}` })
      else this.set({ phase: 'login' })
    } catch (e) {
      this.set({ phase: 'error', error: describeError(e) })
    }
  }

  /** Called by the login screen once Supabase has a session. */
  async afterLogin(): Promise<void> {
    const { data } = await sb().auth.getSession()
    if (!data.session) throw new Error('Connexion interrompue, réessaie.')
    await this.start(data.session.user.id)
  }

  private async start(userId: string): Promise<void> {
    this.userId = userId
    this.set({ ...initial, phase: 'syncing' })
    const s = sb()
    try {
      const profile = await one<ProfileRow>(s.from('profiles').select('*').eq('id', userId).single())
      const priv = await this.loadPrivate(userId)
      this.profiles.set(userId, profile)
      this.keyBackup = priv.key_backup
      this.autoKey = priv.auto_key ?? null
      this.identity = store.identity(userId) ?? null
      await this.loadContacts()
      for (const r of await many<{ conversation_id: string; unread: number }>(s.rpc('unread_counts'))) {
        this.unread.set(r.conversation_id, Number(r.unread))
      }
      this.subscribeDb()
      this.readyAt = Date.now()
      this.set({ phase: 'ready', me: this.meFrom(profile), groups: priv.groups })
      this.refreshContacts()
      void this.heartbeat()
      this.timers.push(
        window.setInterval(() => void this.heartbeat(), HEARTBEAT_MS),
        // Contacts whose Papote stopped without saying goodbye turn offline after a while.
        window.setInterval(() => this.refreshContacts(), 30_000)
      )
      await this.checkCrypto()
    } catch (e) {
      this.set({ phase: 'error', error: describeError(e) })
    }
  }

  private async stop(): Promise<void> {
    this.timers.forEach((t) => clearInterval(t))
    this.timers = []
    for (const ch of [this.db, ...this.typingChannels.values()]) if (ch) void sb().removeChannel(ch)
    this.db = null
    this.dbSubscribedOnce = false
    this.typingChannels.clear()
    this.userId = null
    this.identity = null
    this.keyBackup = null
    this.autoKey = null
    this.profiles.clear()
    this.members = []
    this.unread.clear()
    this.conversations.clear()
    this.convKeys.clear()
    this.wasOnline.clear()
    this.set({ ...initial, phase: 'login' })
  }

  async logout(): Promise<void> {
    // Look offline right away instead of after the heartbeat timeout.
    if (this.userId) await sb().from('profiles').update({ last_seen: new Date(0).toISOString() }).eq('id', this.userId)
    await sb().auth.signOut().catch(() => {})
    // The encryption key stays on this computer (protected by Windows) so the next login needs no recovery key.
    await store.clearAuth()
    await this.stop()
  }

  private async heartbeat(): Promise<void> {
    await sb().rpc('heartbeat').then(() => {}, () => {})
  }

  private subscribeDb(): void {
    this.db = sb()
      .channel('papote-db')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (p) => void this.onMessageRow(p.new as MessageRow))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles' }, (p) => this.onProfile(p.new as ProfileRow))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_members' }, () => this.scheduleReload())
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED') return
        // After a disconnection, fetch what was missed.
        if (this.dbSubscribedOnce) void this.catchUp()
        this.dbSubscribedOnce = true
      })
  }

  private async catchUp(): Promise<void> {
    await this.loadContacts().catch(() => {})
    for (const [conv, c] of this.conversations) {
      const last = c.messages.filter((m) => !m.pending).at(-1)
      if (!c.loaded || !last) continue
      const rows = await many<MessageRow>(
        sb().from('messages').select('*').eq('conversation_id', conv).gt('created_at', new Date(last.ts).toISOString()).order('created_at')
      ).catch(() => [])
      for (const r of rows) await this.onMessageRow(r)
    }
  }

  // ---------- contacts ----------
  private meFrom(p: ProfileRow): Me {
    return {
      userId: p.id,
      email: p.email,
      name: p.display_name || p.email,
      avatarUrl: avatarUrl(p.avatar_path),
      status: isStatus(p.status) ? p.status : 'online',
      personalMessage: p.personal_message
    }
  }

  private nameOf(userId: string): string {
    const p = this.profiles.get(userId)
    return p ? p.display_name || p.email : 'Quelqu’un'
  }

  private async loadContacts(): Promise<void> {
    const s = sb()
    this.members = await many<MemberRow>(s.from('conversation_members').select('conversation_id, user_id, state'))
    const others = [...new Set(this.members.map((m) => m.user_id).filter((u) => u !== this.userId))]
    if (others.length) {
      for (const p of await many<ProfileRow>(s.from('profiles').select('*').in('id', others))) this.profiles.set(p.id, p)
    }
    this.refreshContacts()
  }

  private scheduleReload(): void {
    clearTimeout(this.reloadTimer)
    this.reloadTimer = window.setTimeout(() => void this.loadContacts().catch(() => {}), 300)
  }

  /** The other person in a conversation. */
  private otherOf(conv: string): ProfileRow | undefined {
    const m = this.members.find((x) => x.conversation_id === conv && x.user_id !== this.userId)
    return m && this.profiles.get(m.user_id)
  }

  refreshContacts(): void {
    if (this.state.phase !== 'ready' || !this.userId) return
    const contacts: Contact[] = []
    const requests: ContactRequest[] = []
    for (const mine of this.members.filter((m) => m.user_id === this.userId)) {
      const p = this.otherOf(mine.conversation_id)
      if (!p) continue
      const name = p.display_name || p.email
      if (mine.state === 'invited') {
        requests.push({ roomId: mine.conversation_id, userId: p.id, name, email: p.email })
        continue
      }
      contacts.push({
        userId: p.id,
        roomId: mine.conversation_id,
        email: p.email,
        name,
        status: effectiveStatus(p.status, p.last_seen),
        personalMessage: p.personal_message,
        avatarUrl: avatarUrl(p.avatar_path),
        unread: this.unread.get(mine.conversation_id) ?? 0
      })
    }
    // "X vient de se connecter" — not during the first seconds after startup.
    for (const c of contacts) {
      const online = c.status !== 'offline'
      if (this.wasOnline.get(c.userId) === false && online && Date.now() - this.readyAt > 5000) {
        playSound('online')
        papote.toast({ title: c.name, body: 'vient de se connecter.', roomId: c.roomId })
      }
      this.wasOnline.set(c.userId, online)
    }
    this.set({ contacts, requests })
  }

  private onProfile(p: ProfileRow): void {
    const before = this.profiles.get(p.id)
    this.profiles.set(p.id, p)
    if (p.id === this.userId) {
      this.set({ me: this.meFrom(p) })
      // Keys reset from another computer: this one must be unlocked again.
      if (before?.current_key_id !== p.current_key_id) void this.checkCrypto()
      return
    }
    this.refreshContacts()
  }

  /** Adds a contact by e-mail address; returns the conversation id. */
  async addContact(email: string): Promise<string> {
    const conv = await one<string>(sb().rpc('add_contact', { contact_email: email.trim() }))
    await this.loadContacts()
    return conv
  }

  async acceptRequest(req: ContactRequest): Promise<void> {
    await run(sb().from('conversation_members').update({ state: 'joined' }).eq('conversation_id', req.roomId).eq('user_id', this.userId!))
    await this.loadContacts()
  }

  async declineRequest(req: ContactRequest): Promise<void> {
    await this.leave(req.roomId)
  }

  async removeContact(contact: Contact): Promise<void> {
    await this.leave(contact.roomId)
  }

  private async leave(conv: string): Promise<void> {
    await run(sb().from('conversation_members').delete().eq('conversation_id', conv).eq('user_id', this.userId!))
    this.conversations.delete(conv)
    const ch = this.typingChannels.get(conv)
    if (ch) void sb().removeChannel(ch)
    this.typingChannels.delete(conv)
    await this.loadContacts()
  }

  async moveContact(userId: string, group: string | null): Promise<void> {
    const groups = moveToGroup(this.state.groups, userId, group)
    this.set({ groups })
    await run(sb().from('user_private').update({ groups }).eq('user_id', this.userId!))
  }

  // ---------- me ----------
  private async updateMe(patch: Partial<ProfileRow>): Promise<void> {
    await run(sb().from('profiles').update(patch).eq('id', this.userId!))
  }

  async setStatus(status: Status): Promise<void> {
    this.set({ me: { ...this.state.me!, status } })
    await this.updateMe({ status })
  }

  async setPersonalMessage(msg: string): Promise<void> {
    this.set({ me: { ...this.state.me!, personalMessage: msg } })
    await this.updateMe({ personal_message: msg.slice(0, 130) })
  }

  async setDisplayName(name: string): Promise<void> {
    this.set({ me: { ...this.state.me!, name } })
    await this.updateMe({ display_name: name })
  }

  async setAvatar(file: File): Promise<void> {
    if (file.size > 5 * 1024 * 1024) throw new Error('Image trop lourde (5 Mo maximum).')
    const path = `${this.userId}/${Date.now()}`
    const { error } = await sb().storage.from(AVATARS).upload(path, file, { contentType: file.type, upsert: false })
    if (error) throw error
    await this.updateMe({ avatar_path: path })
    this.set({ me: { ...this.state.me!, avatarUrl: avatarUrl(path) } })
  }

  // ---------- messages ----------
  /** The messages of a conversation, loading them on first use. */
  messages(conv: string): MessageView[] {
    void this.ensureLoaded(conv)
    return this.conversations.get(conv)?.messages ?? []
  }

  private conv(conv: string): Conversation {
    let c = this.conversations.get(conv)
    if (!c) {
      c = { messages: [], loaded: false, hasMore: true }
      this.conversations.set(conv, c)
    }
    return c
  }

  private ensureLoaded(conv: string): Promise<void> {
    const c = this.conv(conv)
    if (c.loaded) return Promise.resolve()
    if (!c.loading) {
      this.watchTyping(conv)
      c.loading = (async () => {
        const rows = await many<MessageRow>(
          sb().from('messages').select('*').eq('conversation_id', conv).order('created_at', { ascending: false }).limit(PAGE)
        )
        c.hasMore = rows.length === PAGE
        for (const v of await Promise.all(rows.reverse().map((r) => this.decryptRow(r)))) this.upsert(c, v)
        c.loaded = true
        this.bump(conv)
      })().finally(() => {
        c.loading = undefined
      })
      c.loading.catch(() => {})
    }
    return c.loading
  }

  /** Adds or replaces a message, keeping the list in time order. */
  private upsert(c: Conversation, v: MessageView): void {
    const i = c.messages.findIndex((m) => m.id === v.id)
    if (i >= 0) c.messages[i] = v
    else {
      c.messages.push(v)
      c.messages.sort((a, b) => a.ts - b.ts)
    }
  }

  async loadOlder(conv: string): Promise<boolean> {
    const c = this.conversations.get(conv)
    const oldest = c?.messages.find((m) => !m.pending)
    if (!c?.loaded || !c.hasMore || !oldest) return false
    const rows = await many<MessageRow>(
      sb()
        .from('messages')
        .select('*')
        .eq('conversation_id', conv)
        .lt('created_at', new Date(oldest.ts).toISOString())
        .order('created_at', { ascending: false })
        .limit(PAGE)
    )
    c.hasMore = rows.length === PAGE
    for (const v of await Promise.all(rows.map((r) => this.decryptRow(r)))) this.upsert(c, v)
    this.bump(conv)
    return rows.length > 0
  }

  private async publicKey(keyId: string): Promise<JsonWebKey> {
    let p = this.publicKeys.get(keyId)
    if (!p) {
      p = one<{ jwk: JsonWebKey }>(sb().from('public_keys').select('jwk').eq('id', keyId).single()).then((r) => r.jwk)
      this.publicKeys.set(keyId, p)
      p.catch(() => this.publicKeys.delete(keyId))
    }
    return p
  }

  private convKey(theirKeyId: string, conv: string): Promise<CryptoKey> {
    const id = this.identity
    if (!id) return Promise.reject(new Error('Déverrouille d’abord cet ordinateur avec ta clé de récupération.'))
    const cacheKey = `${id.keyId}|${theirKeyId}|${conv}`
    let p = this.convKeys.get(cacheKey)
    if (!p) {
      p = this.publicKey(theirKeyId).then((pub) => e2ee.conversationKey(id.privateJwk, pub, conv))
      this.convKeys.set(cacheKey, p)
      p.catch(() => this.convKeys.delete(cacheKey))
    }
    return p
  }

  private async decryptRow(r: MessageRow): Promise<MessageView> {
    const mine = r.sender_id === this.userId
    const base = { id: r.id, senderId: r.sender_id, senderName: this.nameOf(r.sender_id), mine, ts: Date.parse(r.created_at), pending: false, failed: false }
    const myKeyId = mine ? r.sender_key_id : r.recipient_key_id
    if (!this.identity) return { ...base, kind: 'undecryptable', body: 'Déverrouille cet ordinateur pour lire ce message.' }
    if (myKeyId !== this.identity.keyId) return { ...base, kind: 'undecryptable', body: 'Message chiffré avec une ancienne clé : illisible.' }
    try {
      const key = await this.convKey(mine ? r.recipient_key_id : r.sender_key_id, r.conversation_id)
      const payload = await e2ee.decryptMessage(key, r.iv, r.ciphertext, e2ee.messageAad(r.conversation_id, r.sender_id, r.id))
      return { ...base, ...viewOf(payload) }
    } catch {
      return { ...base, kind: 'undecryptable', body: 'Message chiffré impossible à lire.' }
    }
  }

  private async onMessageRow(r: MessageRow): Promise<void> {
    const conv = r.conversation_id
    const existing = this.conversations.get(conv)?.messages.find((m) => m.id === r.id)
    if (existing) {
      // Our own message coming back from the server.
      if (existing.pending) {
        existing.pending = false
        this.bump(conv)
      }
      return
    }
    if (!this.members.some((m) => m.conversation_id === conv)) this.scheduleReload()
    const view = await this.decryptRow(r)
    const c = this.conversations.get(conv)
    if (c && (c.loaded || c.loading)) {
      this.upsert(c, view)
      this.bump(conv)
    }
    if (!view.mine && this.state.phase === 'ready') this.onIncoming(conv, view)
  }

  private onIncoming(conv: string, m: MessageView): void {
    if (!this.state.contacts.some((x) => x.roomId === conv)) return
    if (m.kind === 'nudge') {
      if (!this.nudges.tryTake('in:' + conv)) return
      this.openConversation(conv, false)
      playSound('nudge')
      setTimeout(() => papote.shake(conv), 80)
      return
    }
    if (!this.isConversationFocused(conv)) {
      this.unread.set(conv, (this.unread.get(conv) ?? 0) + 1)
      this.refreshContacts()
      playSound('message')
      if (!this.isConversationOpen(conv)) this.openConversation(conv, false)
      papote.attention(conv)
    }
  }

  markRead(conv: string): void {
    const hadUnread = !!this.unread.get(conv)
    if (hadUnread) {
      this.unread.delete(conv)
      this.refreshContacts()
    }
    const last = this.lastMarked.get(conv) ?? 0
    if (!hadUnread && Date.now() - last < 3000) return
    this.lastMarked.set(conv, Date.now())
    void sb().rpc('mark_read', { conv }).then(() => {}, () => {})
  }

  /** Encrypts and sends; the message shows at once and is marked sent (or failed) afterwards. */
  private async send(conv: string, payload: e2ee.MessagePayload): Promise<void> {
    const id = crypto.randomUUID()
    const c = this.conv(conv)
    const view: MessageView = {
      id,
      senderId: this.userId!,
      senderName: this.state.me?.name ?? '',
      mine: true,
      ts: Date.now(),
      pending: true,
      failed: false,
      ...viewOf(payload)
    }
    this.upsert(c, view)
    this.bump(conv)
    try {
      const identity = this.identity
      if (!identity) throw new Error('Déverrouille d’abord cet ordinateur avec ta clé de récupération.')
      const other = this.otherOf(conv)
      if (!other) throw new Error('Conversation introuvable.')
      if (!other.current_key_id) throw new Error(`${other.display_name || other.email} doit d’abord ouvrir Papote une fois pour activer le chiffrement.`)
      const key = await this.convKey(other.current_key_id, conv)
      const { iv, ciphertext } = await e2ee.encryptMessage(key, payload, e2ee.messageAad(conv, this.userId!, id))
      await run(
        sb().from('messages').insert({
          id,
          conversation_id: conv,
          sender_id: this.userId,
          sender_key_id: identity.keyId,
          recipient_key_id: other.current_key_id,
          iv,
          ciphertext
        })
      )
      view.pending = false
    } catch (e) {
      view.pending = false
      view.failed = true
      throw e
    } finally {
      this.bump(conv)
    }
  }

  sendText(conv: string, text: string): void {
    const body = text.trim()
    if (!body) return
    void this.send(conv, { t: 'text', body }).catch(() => {})
    this.typing(conv, false)
  }

  /** Returns false when rate-limited. */
  sendNudge(conv: string): boolean {
    if (!this.nudges.tryTake(conv)) return false
    void this.send(conv, { t: 'nudge', body: '' }).catch(() => {})
    playSound('nudge')
    papote.shake(conv)
    return true
  }

  sendGif(conv: string, gif: { url: string; w: number; h: number; title: string }): void {
    if (!isGiphyUrl(gif.url)) return
    void this.send(conv, { t: 'gif', body: gif.title, gif: { url: gif.url, w: gif.w, h: gif.h } }).catch(() => {})
  }

  nudgeCooldown(conv: string): number {
    return this.nudges.remainingMs(conv)
  }

  async sendFile(conv: string, file: File): Promise<void> {
    if (!this.identity) throw new Error('Déverrouille d’abord cet ordinateur avec ta clé de récupération.')
    if (file.size > 50 * 1024 * 1024) throw new Error('Fichier trop lourd (50 Mo maximum).')
    const isImage = file.type.startsWith('image/')
    const size = isImage ? await imageSize(file) : {}
    const { data, info } = await encryptAttachment(await file.arrayBuffer())
    const path = `${conv}/${crypto.randomUUID()}`
    const { error } = await sb().storage.from(ATTACHMENTS).upload(path, new Blob([data]), { contentType: 'application/octet-stream' })
    if (error) throw error
    await this.send(conv, {
      t: isImage ? 'image' : 'file',
      body: file.name,
      file: { path, info },
      mimetype: file.type || 'application/octet-stream',
      size: file.size,
      ...size
    })
  }

  // ---------- typing ----------
  private watchTyping(conv: string): void {
    if (this.typingChannels.has(conv)) return
    const ch = sb()
      .channel(`typing:${conv}`, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        const p = payload as { userId?: string; typing?: boolean }
        if (!p.userId || p.userId === this.userId) return
        this.setTyping(conv, p.userId, !!p.typing)
      })
      .subscribe()
    this.typingChannels.set(conv, ch)
  }

  private setTyping(conv: string, userId: string, isTyping: boolean): void {
    const key = `${conv}|${userId}`
    clearTimeout(this.typingTimers.get(key))
    const name = this.nameOf(userId)
    const names = (this.state.typing[conv] ?? []).filter((n) => n !== name)
    if (isTyping) {
      names.push(name)
      // Safety net if the "stopped typing" signal is lost.
      this.typingTimers.set(key, window.setTimeout(() => this.setTyping(conv, userId, false), 7000))
    }
    this.set({ typing: { ...this.state.typing, [conv]: names } })
  }

  typing(conv: string, isTyping: boolean): void {
    this.watchTyping(conv)
    void this.typingChannels
      .get(conv)
      ?.send({ type: 'broadcast', event: 'typing', payload: { userId: this.userId, typing: isTyping } })
      .catch(() => {})
  }

  // ---------- encryption ----------
  /** user_private, tolerating a database not yet updated with the auto_key column. */
  private async loadPrivate(userId: string): Promise<{ groups: GroupsContent; key_backup: e2ee.KeyBackup | null; auto_key?: string | null }> {
    type Row = { groups: GroupsContent; key_backup: e2ee.KeyBackup | null; auto_key?: string | null }
    try {
      return await one<Row>(sb().from('user_private').select('groups, key_backup, auto_key').eq('user_id', userId).single())
    } catch {
      return one<Row>(sb().from('user_private').select('groups, key_backup').eq('user_id', userId).single())
    }
  }

  /** Saves this device's key in the account so the next devices unlock without typing anything. */
  private async enableAutoUnlock(): Promise<void> {
    if (!this.identity || this.autoKey) return
    const autoKey = e2ee.generateRecoveryKey()
    const backup = await e2ee.wrapPrivateKey(this.identity.privateJwk, autoKey)
    const { error } = await sb().from('user_private').update({ key_backup: backup, auto_key: autoKey }).eq('user_id', this.userId!)
    if (error) return // database not updated yet (missing column): try again next time
    this.keyBackup = backup
    this.autoKey = autoKey
  }

  async checkCrypto(): Promise<void> {
    const me = this.userId && this.profiles.get(this.userId)
    if (!me) return
    if (!me.current_key_id) {
      this.set({ crypto: { kind: 'new-account' } })
      await this.setupEncryption().catch((e) => this.set({ crypto: { kind: 'failed', error: describeError(e) } }))
      return
    }
    if (this.identity?.keyId === me.current_key_id) {
      this.set({ crypto: { kind: 'verified' } })
      void this.enableAutoUnlock()
      return
    }
    this.identity = null
    // New device: unlock on its own with the secret kept in the account.
    if (this.autoKey) {
      try {
        await this.verifyWithRecoveryKey(this.autoKey)
        return
      } catch {
        /* backup made for an older key: fall back to the manual panel */
      }
    }
    if (this.state.crypto.kind !== 'skipped') this.set({ crypto: { kind: 'unverified', hasBackup: !!this.keyBackup } })
  }

  /** Creates this account's keys (first time, or after a lost key), saved in the account for every device. */
  async setupEncryption(): Promise<void> {
    const s = sb()
    const userId = this.userId!
    const { privateJwk, publicJwk } = await e2ee.generateIdentity()
    const recoveryKey = e2ee.generateRecoveryKey()
    const backup = await e2ee.wrapPrivateKey(privateJwk, recoveryKey)
    const key = await one<{ id: string }>(s.from('public_keys').insert({ user_id: userId, jwk: publicJwk }).select('id').single())
    // auto_key lets every device of this account unlock on its own (older databases: without it).
    const saved = await s.from('user_private').update({ key_backup: backup, auto_key: recoveryKey }).eq('user_id', userId)
    if (saved.error) await run(s.from('user_private').update({ key_backup: backup }).eq('user_id', userId))
    this.autoKey = saved.error ? null : recoveryKey
    this.identity = { userId, keyId: key.id, privateJwk }
    await store.setIdentity(this.identity)
    this.keyBackup = backup
    await run(s.from('profiles').update({ current_key_id: key.id }).eq('id', userId))
    this.profiles.set(userId, { ...this.profiles.get(userId)!, current_key_id: key.id })
    // Without auto_key (database not updated), the key must still be shown once.
    this.set({ crypto: { kind: 'verified' }, newRecoveryKey: this.autoKey ? undefined : recoveryKey })
    this.redecryptAll()
  }

  /** Unlocks this computer with the recovery key written down when the keys were created. */
  async verifyWithRecoveryKey(recoveryKey: string): Promise<void> {
    const userId = this.userId!
    if (!this.keyBackup) this.keyBackup = (await this.loadPrivate(userId)).key_backup
    if (!this.keyBackup) throw new Error('Aucune sauvegarde de clé sur ce compte.')
    const privateJwk = await e2ee.unwrapPrivateKey(this.keyBackup, recoveryKey)
    const keyId = this.profiles.get(userId)?.current_key_id
    if (!keyId || !e2ee.sameKeyPair(privateJwk, await this.publicKey(keyId))) {
      throw new Error('Cette clé de récupération correspond à une ancienne clé : utilise la plus récente.')
    }
    this.identity = { userId, keyId, privateJwk }
    await store.setIdentity(this.identity)
    this.set({ crypto: { kind: 'verified' } })
    this.redecryptAll()
    void this.enableAutoUnlock()
  }

  /** Lost recovery key: new keys. Old messages stay unreadable on every computer. */
  async resetEncryption(): Promise<void> {
    await this.setupEncryption()
  }

  skipVerification(): void {
    this.set({ crypto: { kind: 'skipped' } })
  }

  dismissRecoveryKey(): void {
    this.set({ newRecoveryKey: undefined })
  }

  /** Throws away decrypted messages so open windows reload them with the new key. */
  private redecryptAll(): void {
    const ids = [...this.conversations.keys()]
    this.conversations.clear()
    this.convKeys.clear()
    ids.forEach((id) => this.bump(id))
  }

  /** Code to compare with the contact (by phone, in person) to be sure nobody swapped the keys. */
  async safetyCode(conv: string): Promise<string | null> {
    const other = this.otherOf(conv)
    if (!this.identity || !other?.current_key_id) return null
    const [mine, theirs] = await Promise.all([this.publicKey(this.identity.keyId), this.publicKey(other.current_key_id)])
    return e2ee.safetyCode(mine, theirs)
  }
}

/** Only GIFs served by Giphy are shown (a message can't make Papote load any other address). */
export function isGiphyUrl(url: unknown): url is string {
  return typeof url === 'string' && /^https:\/\/(media\d*|i)\.giphy\.com\//.test(url)
}

function viewOf(p: e2ee.MessagePayload): Pick<MessageView, 'kind' | 'body' | 'media' | 'gif'> {
  switch (p.t) {
    case 'gif':
      if (!isGiphyUrl(p.gif?.url)) return { kind: 'undecryptable', body: 'GIF non pris en charge.' }
      return { kind: 'gif', body: String(p.body ?? ''), gif: { url: p.gif.url, w: Number(p.gif.w) || 200, h: Number(p.gif.h) || 150 } }
    case 'image':
    case 'file':
      return { kind: p.t, body: p.body, media: { path: p.file.path, file: p.file.info, mimetype: p.mimetype, size: p.size, w: p.w, h: p.h } }
    case 'emote':
    case 'nudge':
    case 'text':
      return { kind: p.t, body: String(p.body ?? '') }
    default:
      return { kind: 'undecryptable', body: 'Type de message inconnu (mets Papote à jour).' }
  }
}

function imageSize(file: File): Promise<{ w?: number; h?: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      resolve({ w: img.naturalWidth, h: img.naturalHeight })
      URL.revokeObjectURL(url)
    }
    img.onerror = () => {
      resolve({})
      URL.revokeObjectURL(url)
    }
    img.src = url
  })
}

export const app = new PapoteApp()
export { describeError }
