/**
 * End-to-end encryption for Papote, with the browser's WebCrypto only.
 *
 * - Each account has an ECDH P-256 identity key pair. The public half is published in Supabase;
 *   the private half stays on the device (encrypted at rest by the OS through Electron's safeStorage).
 * - A backup of the private key, encrypted with a recovery key that only the user knows, is stored
 *   in Supabase so a new device can be unlocked.
 * - Two people share an AES-256-GCM key derived from ECDH(mine, theirs) + HKDF, salted with the
 *   conversation id. Every message is encrypted with a fresh IV and bound to its conversation,
 *   sender and message id (additional authenticated data).
 * - Attachments are encrypted with their own random key (see logic/attachment.ts); that key travels
 *   inside the encrypted message.
 *
 * Limits, on purpose for a first version: no forward secrecy (a stolen private key opens past
 * messages), and public keys are trusted as served by the server.
 */
import type { EncryptedFile } from '../logic/attachment'

export type MessagePayload =
  | { t: 'text'; body: string }
  | { t: 'emote'; body: string }
  | { t: 'nudge'; body: string }
  | { t: 'gif'; body: string; gif: { url: string; w: number; h: number } }
  | {
      t: 'image' | 'file'
      body: string
      file: { path: string; info: Omit<EncryptedFile, 'url'> }
      mimetype: string
      size: number
      w?: number
      h?: number
    }

export interface KeyBackup {
  v: 1
  salt: string
  iv: string
  ct: string
}

const enc = new TextEncoder()
const dec = new TextDecoder()
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const

export function toB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

export function fromB64(s: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
}

const random = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n))

// ---------- identity ----------

export async function generateIdentity(): Promise<{ privateJwk: JsonWebKey; publicJwk: JsonWebKey }> {
  const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveBits'])
  const [privateJwk, publicJwk] = await Promise.all([
    crypto.subtle.exportKey('jwk', pair.privateKey),
    crypto.subtle.exportKey('jwk', pair.publicKey)
  ])
  return { privateJwk, publicJwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y } }
}

/** Checks that a private key really belongs to a public key (both halves of the same pair). */
export function sameKeyPair(privateJwk: JsonWebKey, publicJwk: JsonWebKey): boolean {
  return privateJwk.x === publicJwk.x && privateJwk.y === publicJwk.y
}

// ---------- recovery key ----------

// No I, O, 0 or 1: easy to read back from paper.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const RECOVERY_CHARS = 30 // 150 bits

/** A random recovery key such as "K7QPM-2XWRT-…" (6 groups of 5). */
export function generateRecoveryKey(): string {
  const chars = Array.from(random(RECOVERY_CHARS), (b) => ALPHABET[b % 32])
  const groups: string[] = []
  for (let i = 0; i < chars.length; i += 5) groups.push(chars.slice(i, i + 5).join(''))
  return groups.join('-')
}

/** Upper-cases and drops spaces/dashes so the key can be typed loosely. */
export function normalizeRecoveryKey(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

async function wrappingKey(recoveryKey: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey('raw', enc.encode(normalizeRecoveryKey(recoveryKey)), 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('papote/v1/key-backup') },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

export async function wrapPrivateKey(privateJwk: JsonWebKey, recoveryKey: string): Promise<KeyBackup> {
  const salt = random(16)
  const iv = random(12)
  const key = await wrappingKey(recoveryKey, salt)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(privateJwk)))
  return { v: 1, salt: toB64(salt), iv: toB64(iv), ct: toB64(ct) }
}

export async function unwrapPrivateKey(backup: KeyBackup, recoveryKey: string): Promise<JsonWebKey> {
  const key = await wrappingKey(recoveryKey, fromB64(backup.salt))
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(backup.iv) }, key, fromB64(backup.ct))
    return JSON.parse(dec.decode(plain)) as JsonWebKey
  } catch {
    throw new Error('Clé de récupération incorrecte.')
  }
}

// ---------- conversations ----------

/** The AES key shared by two people for one conversation. Both sides derive the same key. */
export async function conversationKey(myPrivateJwk: JsonWebKey, theirPublicJwk: JsonWebKey, conversationId: string): Promise<CryptoKey> {
  const [priv, pub] = await Promise.all([
    crypto.subtle.importKey('jwk', myPrivateJwk, ECDH, false, ['deriveBits']),
    crypto.subtle.importKey('jwk', theirPublicJwk, ECDH, false, [])
  ])
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256)
  const ikm = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(conversationId), info: enc.encode('papote/v1/messages') },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

/** Binds a ciphertext to where it belongs, so the server can't move it to another message. */
export function messageAad(conversationId: string, senderId: string, messageId: string): string {
  return `${conversationId}|${senderId}|${messageId}`
}

export async function encryptMessage(key: CryptoKey, payload: MessagePayload, aad: string): Promise<{ iv: string; ciphertext: string }> {
  const iv = random(12)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, enc.encode(JSON.stringify(payload)))
  return { iv: toB64(iv), ciphertext: toB64(ct) }
}

export async function decryptMessage(key: CryptoKey, iv: string, ciphertext: string, aad: string): Promise<MessagePayload> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv), additionalData: enc.encode(aad) }, key, fromB64(ciphertext))
  const p = JSON.parse(dec.decode(plain)) as MessagePayload
  if (!p || typeof p !== 'object' || typeof p.t !== 'string') throw new Error('Message illisible')
  return p
}

/** A short code two people can compare (by phone, in person) to check nobody swapped their keys. */
export async function safetyCode(a: JsonWebKey, b: JsonWebKey): Promise<string> {
  const parts = [a, b].map((k) => `${k.x}.${k.y}`).sort()
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(parts.join('|'))))
  const digits = Array.from(hash.slice(0, 12), (x) => String(x % 100).padStart(2, '0')).join('')
  return digits.match(/.{4}/g)!.join(' ')
}
