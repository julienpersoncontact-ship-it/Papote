import { EventType, type MatrixClient, type MatrixEvent } from 'matrix-js-sdk'
import { isNudge } from '../logic/nudge'
import type { EncryptedFile } from '../logic/attachment'

export type MessageKind = 'text' | 'emote' | 'nudge' | 'image' | 'file' | 'undecryptable' | 'notice'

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
  media?: { url?: string; file?: Omit<EncryptedFile, 'url'> & { url: string }; mimetype?: string; size?: number; w?: number; h?: number }
}

/** Projects a room's live timeline into what the conversation window displays. */
export function roomMessages(client: MatrixClient, roomId: string): MessageView[] {
  const room = client.getRoom(roomId)
  if (!room) return []
  const me = client.getUserId()
  const out: MessageView[] = []
  for (const ev of room.getLiveTimeline().getEvents()) {
    const v = toView(ev, me, (id) => room.getMember(id)?.name ?? id)
    if (v) out.push(v)
  }
  return out
}

function toView(ev: MatrixEvent, me: string | null, nameOf: (id: string) => string): MessageView | null {
  const type = ev.getType()
  if (type !== EventType.RoomMessage && type !== EventType.RoomMessageEncrypted) return null
  if (ev.isRedacted()) return null
  const senderId = ev.getSender() ?? ''
  const base = {
    id: ev.getId() ?? ev.getTxnId() ?? String(ev.getTs()),
    senderId,
    senderName: nameOf(senderId),
    mine: senderId === me,
    ts: ev.getTs(),
    pending: ev.isSending(),
    failed: ev.status === 'not_sent'
  }
  if (ev.isDecryptionFailure()) return { ...base, kind: 'undecryptable', body: 'Message chiffré impossible à lire sur cet appareil.' }
  if (ev.isEncrypted() && !ev.getClearContent()) return { ...base, kind: 'undecryptable', body: 'Déchiffrement…' }
  const c = ev.getContent()
  const body = typeof c.body === 'string' ? c.body : ''
  if (isNudge(c)) return { ...base, kind: 'nudge', body }
  switch (c.msgtype) {
    case 'm.emote':
      return { ...base, kind: 'emote', body }
    case 'm.notice':
      return { ...base, kind: 'notice', body }
    case 'm.image':
    case 'm.file':
    case 'm.video':
    case 'm.audio': {
      const info = (c.info ?? {}) as { mimetype?: string; size?: number; w?: number; h?: number }
      return {
        ...base,
        kind: c.msgtype === 'm.image' ? 'image' : 'file',
        body,
        media: { url: typeof c.url === 'string' ? c.url : undefined, file: c.file, ...info }
      }
    }
    default:
      return { ...base, kind: 'text', body }
  }
}
