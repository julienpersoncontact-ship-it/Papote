import {
  ClientEvent,
  EventType,
  MatrixEvent,
  MatrixEventEvent,
  MsgType,
  Preset,
  RoomEvent,
  RoomMemberEvent,
  SetPresence,
  SyncState,
  UserEvent,
  type MatrixClient,
  type Room
} from 'matrix-js-sdk'
import {
  CryptoEvent,
  decodeRecoveryKey,
  VerificationPhase,
  VerificationRequestEvent,
  VerifierEvent,
  type GeneratedSas,
  type VerificationRequest
} from 'matrix-js-sdk/lib/crypto-api/index.js'
import type { StoredSession } from '../../shared/ipc'
import { papote } from '../platform'
import { addDirectRoom, GROUPS_EVENT, moveToGroup, pickDirectRooms, type Contact, type GroupsContent } from '../logic/contacts'
import { fromPresence, STATUS_PROFILE_KEY, toPresence, type Status } from '../logic/status'
import { isNudge, nudgeContent, NudgeLimiter } from '../logic/nudge'
import { encryptAttachment } from '../logic/attachment'
import { buildClient } from './session'
import { playSound } from '../sounds'

export type Phase = 'starting' | 'login' | 'syncing' | 'ready' | 'error'

export interface Me {
  userId: string
  name: string
  avatarUrl?: string
  status: Status
  personalMessage: string
}

export interface ContactRequest {
  roomId: string
  userId: string
  name: string
}

/** Encryption setup state of this device. */
export type CryptoSetup =
  | { kind: 'checking' }
  | { kind: 'verified' }
  | { kind: 'unverified'; hasSecretStorage: boolean } // account has cross-signing; this device isn't trusted yet
  | { kind: 'new-account' } // no cross-signing at all yet
  | { kind: 'skipped' }

export type SasState =
  | { kind: 'idle' }
  | { kind: 'waiting'; text: string }
  | { kind: 'emoji'; emoji: Array<[string, string]>; confirm(): void; mismatch(): void }
  | { kind: 'done' }
  | { kind: 'failed'; text: string }

/** A pending user-interactive auth step (needed to publish cross-signing keys). */
export type UiaPrompt = { kind: 'password' } | { kind: 'oauth'; url: string } | null

export interface State {
  phase: Phase
  error?: string
  me?: Me
  contacts: Contact[]
  groups?: GroupsContent
  requests: ContactRequest[]
  crypto: CryptoSetup
  sas: SasState
  uia: UiaPrompt
  /** Recovery key to show once, after first-time setup. */
  newRecoveryKey?: string
  /** Bumped whenever any room's timeline or typing state changes. */
  roomVersion: Record<string, number>
  typing: Record<string, string[]>
}

const initial: State = {
  phase: 'starting',
  contacts: [],
  requests: [],
  crypto: { kind: 'checking' },
  sas: { kind: 'idle' },
  uia: null,
  roomVersion: {},
  typing: {}
}

type Listener = () => void

class PapoteApp {
  private state: State = initial
  private listeners = new Set<Listener>()
  client: MatrixClient | null = null
  private session: StoredSession | null = null
  private recoveryKey: Uint8Array<ArrayBuffer> | null = null
  private profileStatus = new Map<string, unknown>()
  private extendedProfiles = false
  private readyAt = 0
  private nudges = new NudgeLimiter()
  private uiaResolve: ((v: string | null) => void) | null = null
  /** Hook set by the UI layer: open (or focus) a conversation window. */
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
    const saved = await papote.session.load()
    if (saved) await this.start(saved)
    else this.set({ phase: 'login' })
  }

  async start(session: StoredSession): Promise<void> {
    this.session = session
    this.set({ ...initial, phase: 'syncing' })
    try {
      await papote.session.save(session)
      const client = buildClient(session, {
        getSecretStorageKey: async ({ keys }) => {
          if (!this.recoveryKey) return null
          const keyId = Object.keys(keys)[0]
          return keyId ? [keyId, this.recoveryKey] : null
        }
      })
      this.client = client
      await client.initRustCrypto({ cryptoDatabasePrefix: `papote-${session.userId}-${session.deviceId}` })
      this.wire(client)
      this.extendedProfiles = await client.doesServerSupportExtendedProfiles().catch(() => false)
      await client.startClient({ initialSyncLimit: 30, lazyLoadMembers: true })
    } catch (e) {
      this.set({ phase: 'error', error: describe(e) })
    }
  }

  async logout(): Promise<void> {
    const c = this.client
    this.client = null
    try {
      await c?.logout(true)
    } catch {
      /* the token may already be invalid */
    }
    c?.stopClient()
    await papote.session.clear()
    this.set({ ...initial, phase: 'login' })
  }

  private wire(c: MatrixClient): void {
    c.on(ClientEvent.Sync, (state) => {
      if (state === SyncState.Prepared) void this.onReady()
      if (state === SyncState.Error && this.state.phase === 'syncing') this.set({ phase: 'error', error: 'Impossible de joindre le serveur.' })
    })
    c.on(ClientEvent.AccountData, (ev) => {
      if (ev.getType() === EventType.Direct || ev.getType() === GROUPS_EVENT) this.refreshContacts()
    })
    c.on(RoomEvent.MyMembership, () => this.refreshContacts())
    c.on(RoomEvent.Timeline, (ev, room, toStart) => {
      if (!room) return
      this.bump(room.roomId)
      if (!toStart && this.state.phase === 'ready') this.onIncoming(ev, room)
    })
    c.on(RoomEvent.LocalEchoUpdated, (_ev, room) => this.bump(room.roomId))
    c.on(MatrixEventEvent.Decrypted, (ev) => {
      const roomId = ev.getRoomId()
      if (roomId) this.bump(roomId)
    })
    c.on(RoomMemberEvent.Typing, (_ev, member) => {
      const room = c.getRoom(member.roomId)
      if (!room) return
      const names = room.currentState.getMembers().filter((m) => m.typing && m.userId !== c.getUserId()).map((m) => m.name)
      this.set({ typing: { ...this.state.typing, [member.roomId]: names } })
    })
    c.on(UserEvent.Presence, (ev, user) => void this.onPresence(user.userId, ev))
    c.on(UserEvent.DisplayName, () => this.refreshContacts())
    c.on(UserEvent.AvatarUrl, () => this.refreshContacts())
    c.on(CryptoEvent.VerificationRequestReceived, (req) => {
      if (req.isSelfVerification) this.runSas(req, false)
    })
    c.on(CryptoEvent.KeysChanged, () => void this.checkCrypto())
  }

  private async onReady(): Promise<void> {
    if (this.state.phase === 'ready') return
    const c = this.client!
    const userId = c.getUserId()!
    const profile = await c.getProfileInfo(userId).catch(() => ({}) as { displayname?: string; avatar_url?: string })
    const myStatus = this.extendedProfiles ? await c.getExtendedProfileProperty(userId, STATUS_PROFILE_KEY).catch(() => undefined) : undefined
    const user = c.getUser(userId)
    const presence = user?.presence
    this.readyAt = Date.now()
    this.set({
      phase: 'ready',
      me: {
        userId,
        name: profile.displayname ?? userId,
        avatarUrl: profile.avatar_url,
        status: presence === 'offline' ? 'online' : fromPresence(presence ?? 'online', myStatus),
        personalMessage: user?.presenceStatusMsg ?? ''
      }
    })
    this.refreshContacts()
    void this.setStatus(this.state.me!.status)
    void this.checkCrypto()
  }

  // ---------- contacts ----------
  private usable = (roomId: string): boolean => {
    const m = this.client?.getRoom(roomId)?.getMyMembership()
    return m === 'join'
  }

  refreshContacts(): void {
    const c = this.client
    if (!c || this.state.phase !== 'ready') return
    const mDirect = c.getAccountData(EventType.Direct)?.getContent<Record<string, string[]>>()
    const groups = c.getAccountData(GROUPS_EVENT as never)?.getContent<GroupsContent>()
    const contacts: Contact[] = []
    for (const [userId, roomId] of pickDirectRooms(mDirect, this.usable)) {
      const room = c.getRoom(roomId)!
      const user = c.getUser(userId)
      const member = room.getMember(userId)
      contacts.push({
        userId,
        roomId,
        name: user?.displayName || member?.name || userId,
        status: fromPresence(user?.presence, this.profileStatus.get(userId)),
        personalMessage: user?.presenceStatusMsg ?? '',
        avatarUrl: user?.avatarUrl || member?.getMxcAvatarUrl() || undefined,
        unread: this.unread.get(roomId) ?? 0
      })
    }
    const requests: ContactRequest[] = c
      .getRooms()
      .filter((r) => r.getMyMembership() === 'invite')
      .map((r) => {
        const inviter = r.getDMInviter() ?? r.currentState.getStateEvents(EventType.RoomMember, c.getUserId()!)?.getSender() ?? ''
        return { roomId: r.roomId, userId: inviter, name: r.getMember(inviter)?.name ?? inviter }
      })
    this.set({ contacts, groups, requests })
  }

  private async onPresence(userId: string, ev: MatrixEvent | undefined): Promise<void> {
    const c = this.client
    if (!c || userId === c.getUserId()) return
    const before = this.state.contacts.find((x) => x.userId === userId)
    if (this.extendedProfiles && ev?.getContent().presence !== 'offline') {
      const s = await c.getExtendedProfileProperty(userId, STATUS_PROFILE_KEY).catch(() => undefined)
      this.profileStatus.set(userId, s)
    }
    this.refreshContacts()
    const after = this.state.contacts.find((x) => x.userId === userId)
    // "X vient de se connecter" — not during the first seconds, when the initial presence floods in.
    if (before && after && before.status === 'offline' && after.status !== 'offline' && Date.now() - this.readyAt > 5000) {
      playSound('online')
      papote.toast({ title: after.name, body: 'vient de se connecter.', roomId: after.roomId })
    }
  }

  async addContact(userId: string): Promise<string> {
    const c = this.client!
    const existing = this.state.contacts.find((x) => x.userId === userId)
    if (existing) return existing.roomId
    const { room_id } = await c.createRoom({
      is_direct: true,
      invite: [userId],
      preset: Preset.TrustedPrivateChat,
      initial_state: [{ type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } }]
    })
    await this.recordDirect(userId, room_id)
    return room_id
  }

  private async recordDirect(userId: string, roomId: string): Promise<void> {
    const c = this.client!
    const mDirect = c.getAccountData(EventType.Direct)?.getContent<Record<string, string[]>>()
    await c.setAccountData(EventType.Direct, addDirectRoom(mDirect, userId, roomId))
  }

  async acceptRequest(req: ContactRequest): Promise<void> {
    await this.client!.joinRoom(req.roomId)
    if (req.userId) await this.recordDirect(req.userId, req.roomId)
  }

  async declineRequest(req: ContactRequest): Promise<void> {
    await this.client!.leave(req.roomId)
  }

  async removeContact(contact: Contact): Promise<void> {
    const c = this.client!
    const mDirect = { ...(c.getAccountData(EventType.Direct)?.getContent<Record<string, string[]>>() ?? {}) }
    mDirect[contact.userId] = (mDirect[contact.userId] ?? []).filter((r) => r !== contact.roomId)
    if (mDirect[contact.userId].length === 0) delete mDirect[contact.userId]
    await c.setAccountData(EventType.Direct, mDirect)
    await c.leave(contact.roomId)
  }

  async moveContact(userId: string, group: string | null): Promise<void> {
    await this.client!.setAccountData(GROUPS_EVENT as never, moveToGroup(this.state.groups, userId, group) as never)
  }

  // ---------- me ----------
  async setStatus(status: Status): Promise<void> {
    const c = this.client!
    const me = this.state.me!
    this.set({ me: { ...me, status } })
    const presence = toPresence(status)
    await c.setSyncPresence(presence === 'offline' ? SetPresence.Offline : presence === 'unavailable' ? SetPresence.Unavailable : SetPresence.Online)
    await c.setPresence({ presence, status_msg: me.personalMessage }).catch(() => {})
    if (this.extendedProfiles) await c.setExtendedProfileProperty(STATUS_PROFILE_KEY, status).catch(() => {})
  }

  async setPersonalMessage(msg: string): Promise<void> {
    const me = this.state.me!
    this.set({ me: { ...me, personalMessage: msg } })
    await this.client!.setPresence({ presence: toPresence(me.status), status_msg: msg }).catch(() => {})
  }

  async setDisplayName(name: string): Promise<void> {
    await this.client!.setDisplayName(name)
    this.set({ me: { ...this.state.me!, name } })
  }

  async setAvatar(file: File): Promise<void> {
    const { content_uri } = await this.client!.uploadContent(file, { name: file.name, type: file.type })
    await this.client!.setAvatarUrl(content_uri)
    this.set({ me: { ...this.state.me!, avatarUrl: content_uri } })
  }

  // ---------- messages ----------
  private unread = new Map<string, number>()

  markRead(roomId: string): void {
    if (this.unread.get(roomId)) {
      this.unread.delete(roomId)
      this.refreshContacts()
    }
    const room = this.client?.getRoom(roomId)
    const last = room?.getLiveTimeline().getEvents().at(-1)
    if (last && !last.isSending()) void this.client!.sendReadReceipt(last).catch(() => {})
  }

  private onIncoming(ev: MatrixEvent, room: Room): void {
    const c = this.client!
    if (ev.getSender() === c.getUserId()) return
    const contact = this.state.contacts.find((x) => x.roomId === room.roomId)
    if (!contact) return
    const handle = (): void => {
      if (ev.getType() !== EventType.RoomMessage) return
      if (isNudge(ev.getContent())) {
        if (!this.nudges.tryTake('in:' + room.roomId)) return
        this.openConversation(room.roomId, false)
        playSound('nudge')
        setTimeout(() => papote.shake(room.roomId), 80)
        return
      }
      if (!this.isConversationFocused(room.roomId)) {
        this.unread.set(room.roomId, (this.unread.get(room.roomId) ?? 0) + 1)
        this.refreshContacts()
        playSound('message')
        if (!this.isConversationOpen(room.roomId)) this.openConversation(room.roomId, false)
        papote.attention(room.roomId)
      }
    }
    if (ev.isBeingDecrypted() || ev.isEncrypted() && !ev.getClearContent()) ev.once(MatrixEventEvent.Decrypted, handle)
    else handle()
  }

  sendText(roomId: string, text: string): void {
    const body = text.trim()
    if (!body) return
    void this.client!.sendMessage(roomId, { msgtype: MsgType.Text, body })
    void this.client!.sendTyping(roomId, false, 0).catch(() => {})
  }

  /** Returns false when rate-limited. */
  sendNudge(roomId: string): boolean {
    if (!this.nudges.tryTake(roomId)) return false
    void this.client!.sendMessage(roomId, nudgeContent(this.state.me?.name ?? '') as never)
    playSound('nudge')
    papote.shake(roomId)
    return true
  }

  nudgeCooldown(roomId: string): number {
    return this.nudges.remainingMs(roomId)
  }

  typing(roomId: string, isTyping: boolean): void {
    void this.client?.sendTyping(roomId, isTyping, 6000).catch(() => {})
  }

  async sendFile(roomId: string, file: File): Promise<void> {
    const c = this.client!
    const isImage = file.type.startsWith('image/')
    const info: Record<string, unknown> = { mimetype: file.type || 'application/octet-stream', size: file.size }
    if (isImage) Object.assign(info, await imageSize(file))
    const content: Record<string, unknown> = { msgtype: isImage ? MsgType.Image : MsgType.File, body: file.name, info }
    if (c.isRoomEncrypted(roomId)) {
      const { data, info: enc } = await encryptAttachment(await file.arrayBuffer())
      const { content_uri } = await c.uploadContent(new Blob([data]), { type: 'application/octet-stream', includeFilename: false })
      content.file = { ...enc, url: content_uri }
    } else {
      const { content_uri } = await c.uploadContent(file, { name: file.name, type: file.type })
      content.url = content_uri
    }
    await c.sendMessage(roomId, content as never)
  }

  async loadOlder(roomId: string): Promise<boolean> {
    const room = this.client?.getRoom(roomId)
    if (!room) return false
    const before = room.getLiveTimeline().getEvents().length
    await this.client!.scrollback(room, 30)
    return room.getLiveTimeline().getEvents().length > before
  }

  // ---------- encryption ----------
  async checkCrypto(): Promise<void> {
    const c = this.client
    const crypto = c?.getCrypto()
    if (!c || !crypto || this.state.crypto.kind === 'skipped') return
    const status = await crypto.getDeviceVerificationStatus(c.getUserId()!, c.getDeviceId()!)
    if (status?.crossSigningVerified) {
      this.set({ crypto: { kind: 'verified' } })
      void crypto.checkKeyBackupAndEnable().catch(() => {})
      return
    }
    const hasKeys = await crypto.userHasCrossSigningKeys(c.getUserId()!, true)
    if (!hasKeys) this.set({ crypto: { kind: 'new-account' } })
    else this.set({ crypto: { kind: 'unverified', hasSecretStorage: await c.secretStorage.hasKey() } })
  }

  skipVerification(): void {
    this.set({ crypto: { kind: 'skipped' } })
  }

  /** Unlocks this device with the account's recovery key: trusts it via cross-signing and restores the key backup. */
  async verifyWithRecoveryKey(key: string): Promise<void> {
    const crypto = this.client!.getCrypto()!
    this.recoveryKey = decodeRecoveryKey(key.trim())
    try {
      await crypto.bootstrapCrossSigning({})
      await crypto.loadSessionBackupPrivateKeyFromSecretStorage().catch(() => {})
      await crypto.checkKeyBackupAndEnable()
      void crypto.restoreKeyBackup().then(() => this.refreshContacts(), () => {})
    } finally {
      this.recoveryKey = null
    }
    await this.checkCrypto()
  }

  /** First-time setup: cross-signing + secret storage + key backup; shows the generated recovery key once. */
  async setupEncryption(): Promise<void> {
    const crypto = this.client!.getCrypto()!
    let generated: string | undefined
    await crypto.bootstrapCrossSigning({ authUploadDeviceSigningKeys: (makeRequest) => this.withUia(makeRequest) })
    await crypto.bootstrapSecretStorage({
      setupNewKeyBackup: true,
      createSecretStorageKey: async () => {
        const k = await crypto.createRecoveryKeyFromPassphrase()
        generated = k.encodedPrivateKey
        this.recoveryKey = k.privateKey
        return k
      }
    })
    this.recoveryKey = null
    this.set({ newRecoveryKey: generated })
    await this.checkCrypto()
  }

  dismissRecoveryKey(): void {
    this.set({ newRecoveryKey: undefined })
  }

  private async withUia<T>(makeRequest: (auth: Record<string, unknown> | null) => Promise<T>): Promise<T> {
    try {
      return await makeRequest(null)
    } catch (e) {
      const data = (e as { data?: { flows?: Array<{ stages: string[] }>; params?: Record<string, { url?: string }>; session?: string } }).data
      if (!data?.flows) throw e
      const stages = data.flows.flatMap((f) => f.stages)
      const reset = stages.find((s) => s.endsWith('cross_signing_reset'))
      if (reset) {
        // OAuth servers: the user approves the key reset on the account page, then we retry.
        const url = data.params?.[reset]?.url ?? ''
        const ok = await this.promptUia({ kind: 'oauth', url })
        if (ok === null) throw new Error('Configuration annulée')
        return makeRequest({ session: data.session })
      }
      if (stages.includes('m.login.password')) {
        const password = await this.promptUia({ kind: 'password' })
        if (password === null) throw new Error('Configuration annulée')
        return makeRequest({
          type: 'm.login.password',
          identifier: { type: 'm.id.user', user: this.client!.getUserId() },
          password,
          session: data.session
        })
      }
      throw e
    }
  }

  private promptUia(prompt: NonNullable<UiaPrompt>): Promise<string | null> {
    this.set({ uia: prompt })
    if (prompt.kind === 'oauth' && prompt.url) papote.openExternal(prompt.url)
    return new Promise((resolve) => {
      this.uiaResolve = (v) => {
        this.set({ uia: null })
        resolve(v)
      }
    })
  }

  answerUia(value: string | null): void {
    this.uiaResolve?.(value)
    this.uiaResolve = null
  }

  /** Emoji verification against another of the user's own devices. */
  async verifyWithOtherDevice(): Promise<void> {
    const req = await this.client!.getCrypto()!.requestOwnUserVerification()
    this.runSas(req, true)
  }

  private runSas(req: VerificationRequest, initiatedHere: boolean): void {
    this.set({ sas: { kind: 'waiting', text: initiatedHere ? 'Accepte la demande sur ton autre appareil…' : 'Demande de vérification reçue…' } })
    const onChange = async (): Promise<void> => {
      if (req.phase === VerificationPhase.Requested && !initiatedHere) await req.accept()
      if (req.phase === VerificationPhase.Ready && initiatedHere) {
        const verifier = await req.startVerification('m.sas.v1')
        this.attachVerifier(verifier)
        void verifier.verify().catch(() => {})
      }
      if (req.phase === VerificationPhase.Started && req.verifier && !initiatedHere) {
        this.attachVerifier(req.verifier)
        void req.verifier.verify().catch(() => {})
      }
      if (req.phase === VerificationPhase.Done) {
        req.off(VerificationRequestEvent.Change, onChange)
        this.set({ sas: { kind: 'done' } })
        await this.checkCrypto()
        void this.client!.getCrypto()!.checkKeyBackupAndEnable().catch(() => {})
      }
      if (req.phase === VerificationPhase.Cancelled) {
        req.off(VerificationRequestEvent.Change, onChange)
        this.set({ sas: { kind: 'failed', text: 'La vérification a été annulée.' } })
      }
    }
    req.on(VerificationRequestEvent.Change, () => void onChange())
    void onChange()
  }

  private attachedVerifiers = new WeakSet<object>()
  private attachVerifier(verifier: NonNullable<VerificationRequest['verifier']>): void {
    if (this.attachedVerifiers.has(verifier)) return
    this.attachedVerifiers.add(verifier)
    verifier.on(VerifierEvent.ShowSas, (cb) => {
      const sas: GeneratedSas = cb.sas
      this.set({
        sas: {
          kind: 'emoji',
          emoji: (sas.emoji ?? []).map(([e, n]) => [e, n]),
          confirm: () => {
            this.set({ sas: { kind: 'waiting', text: 'En attente de la confirmation de l’autre appareil…' } })
            void cb.confirm()
          },
          mismatch: () => {
            cb.cancel()
            this.set({ sas: { kind: 'failed', text: 'Les emojis ne correspondaient pas : vérification annulée.' } })
          }
        }
      })
    })
  }

  closeSas(): void {
    this.set({ sas: { kind: 'idle' } })
  }
}

function describe(e: unknown): string {
  if (e instanceof Error) return e.message
  return String(e)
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
export { describe as describeError }
