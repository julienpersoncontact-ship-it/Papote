// Papote Bot 🤖 — un contact automatique pour tester Papote.
//
// Il tourne dans Supabase (Edge Function) et se réveille quand quelqu'un lui écrit
// ou l'ajoute (voir supabase/migration-3-bot.sql). Il chiffre et déchiffre ses messages
// exactement comme l'appli : il teste donc aussi le chiffrement de bout en bout.
//
// Secrets à définir dans Supabase (Edge Functions → Secrets) :
//   BOT_EMAIL, BOT_PASSWORD  — le compte du bot (créé dans Authentication → Users)
//   BOT_HOOK_SECRET          — le même mot secret que dans migration-3-bot.sql
//   GIPHY_KEY (facultatif)   — pour répondre « gif … »
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

// ====================== chiffrement (copie de src/renderer/backend/e2ee.ts) ======================
type MessagePayload =
  | { t: 'text'; body: string }
  | { t: 'emote'; body: string }
  | { t: 'nudge'; body: string }
  | { t: 'gif'; body: string; gif: { url: string; w: number; h: number } }
  | {
      t: 'image' | 'file'
      body: string
      file: { path: string; info: unknown }
      mimetype: string
      size: number
      w?: number
      h?: number
    }

interface KeyBackup {
  v: 1
  salt: string
  iv: string
  ct: string
}

const enc = new TextEncoder()
const dec = new TextDecoder()
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const

function toB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function fromB64(s: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
}

const random = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n))

// ---------- identity ----------

async function generateIdentity(): Promise<{ privateJwk: JsonWebKey; publicJwk: JsonWebKey }> {
  const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveBits'])
  const [privateJwk, publicJwk] = await Promise.all([
    crypto.subtle.exportKey('jwk', pair.privateKey),
    crypto.subtle.exportKey('jwk', pair.publicKey)
  ])
  return { privateJwk, publicJwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y } }
}

/** Checks that a private key really belongs to a public key (both halves of the same pair). */
function sameKeyPair(privateJwk: JsonWebKey, publicJwk: JsonWebKey): boolean {
  return privateJwk.x === publicJwk.x && privateJwk.y === publicJwk.y
}

// ---------- recovery key ----------

// No I, O, 0 or 1: easy to read back from paper.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const RECOVERY_CHARS = 30 // 150 bits

/** A random recovery key such as "K7QPM-2XWRT-…" (6 groups of 5). */
function generateRecoveryKey(): string {
  const chars = Array.from(random(RECOVERY_CHARS), (b) => ALPHABET[b % 32])
  const groups: string[] = []
  for (let i = 0; i < chars.length; i += 5) groups.push(chars.slice(i, i + 5).join(''))
  return groups.join('-')
}

/** Upper-cases and drops spaces/dashes so the key can be typed loosely. */
function normalizeRecoveryKey(input: string): string {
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

async function wrapPrivateKey(privateJwk: JsonWebKey, recoveryKey: string): Promise<KeyBackup> {
  const salt = random(16)
  const iv = random(12)
  const key = await wrappingKey(recoveryKey, salt)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(privateJwk)))
  return { v: 1, salt: toB64(salt), iv: toB64(iv), ct: toB64(ct) }
}

async function unwrapPrivateKey(backup: KeyBackup, recoveryKey: string): Promise<JsonWebKey> {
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
async function conversationKey(myPrivateJwk: JsonWebKey, theirPublicJwk: JsonWebKey, conversationId: string): Promise<CryptoKey> {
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
function messageAad(conversationId: string, senderId: string, messageId: string): string {
  return `${conversationId}|${senderId}|${messageId}`
}

async function encryptMessage(key: CryptoKey, payload: MessagePayload, aad: string): Promise<{ iv: string; ciphertext: string }> {
  const iv = random(12)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, enc.encode(JSON.stringify(payload)))
  return { iv: toB64(iv), ciphertext: toB64(ct) }
}

async function decryptMessage(key: CryptoKey, iv: string, ciphertext: string, aad: string): Promise<MessagePayload> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv), additionalData: enc.encode(aad) }, key, fromB64(ciphertext))
  const p = JSON.parse(dec.decode(plain)) as MessagePayload
  if (!p || typeof p !== 'object' || typeof p.t !== 'string') throw new Error('Message illisible')
  return p
}

/** A short code two people can compare (by phone, in person) to check nobody swapped their keys. */
async function safetyCode(a: JsonWebKey, b: JsonWebKey): Promise<string> {
  const parts = [a, b].map((k) => `${k.x}.${k.y}`).sort()
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(parts.join('|'))))
  const digits = Array.from(hash.slice(0, 12), (x) => String(x % 100).padStart(2, '0')).join('')
  return digits.match(/.{4}/g)!.join(' ')
}

// ================================================================================================

const BOT_NAME = 'Papote Bot 🤖'
const BOT_PM = 'Écris « aide » pour voir ce que je sais faire'
const ALWAYS = '2099-12-31T00:00:00Z' // le bot apparaît toujours « En ligne »

interface MessageRow {
  id: string
  conversation_id: string
  sender_id: string
  sender_key_id: string
  recipient_key_id: string
  iv: string
  ciphertext: string
}
interface MemberRow {
  conversation_id: string
  user_id: string
  state: 'invited' | 'joined'
}
interface Bot {
  sb: SupabaseClient
  id: string
  keyId: string
  privateJwk: JsonWebKey
}

const env = (k: string): string => (Deno.env.get(k) ?? '').trim()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let cached: Bot | null = null

/** Connexion au compte du bot, et ses clés (créées au premier lancement). */
async function bot(): Promise<Bot> {
  if (cached) {
    const { data } = await cached.sb.auth.getSession()
    if (data.session) return cached
  }
  const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { auth: { persistSession: false } })
  const { data, error } = await sb.auth.signInWithPassword({ email: env('BOT_EMAIL'), password: env('BOT_PASSWORD') })
  if (error || !data.user) throw new Error('Connexion du bot impossible : ' + (error?.message ?? 'inconnue'))
  const id = data.user.id

  const { data: me } = await sb.from('profiles').select('current_key_id').eq('id', id).single()
  const { data: priv } = await sb.from('user_private').select('key_backup, auto_key').eq('user_id', id).single()
  let keyId = me?.current_key_id as string | null
  let privateJwk: JsonWebKey | null = null
  if (keyId && priv?.key_backup && priv?.auto_key) {
    privateJwk = await unwrapPrivateKey(priv.key_backup as KeyBackup, priv.auto_key as string).catch(() => null)
  }
  if (!keyId || !privateJwk) {
    // Premier lancement (ou clés perdues) : nouvelles clés, gardées dans le compte du bot.
    const ident = await generateIdentity()
    const autoKey = generateRecoveryKey()
    const backup = await wrapPrivateKey(ident.privateJwk, autoKey)
    const { data: k, error: e } = await sb.from('public_keys').insert({ user_id: id, jwk: ident.publicJwk }).select('id').single()
    if (e || !k) throw new Error('Création des clés impossible : ' + e?.message)
    await sb.from('user_private').update({ key_backup: backup, auto_key: autoKey }).eq('user_id', id)
    await sb.from('profiles').update({ current_key_id: k.id }).eq('id', id)
    keyId = k.id as string
    privateJwk = ident.privateJwk
  }
  await sb.from('profiles').update({ display_name: BOT_NAME, personal_message: BOT_PM, status: 'online', last_seen: ALWAYS }).eq('id', id)
  cached = { sb, id, keyId, privateJwk }
  return cached
}

async function publicKey(b: Bot, keyId: string): Promise<JsonWebKey> {
  const { data, error } = await b.sb.from('public_keys').select('jwk').eq('id', keyId).single()
  if (error || !data) throw new Error('Clé publique introuvable')
  return data.jwk as JsonWebKey
}

/** Envoie un message chiffré dans une conversation (à la clé actuelle de l'autre personne). */
async function send(b: Bot, conv: string, payload: MessagePayload): Promise<void> {
  const { data: other } = await b.sb.from('conversation_members').select('user_id').eq('conversation_id', conv).neq('user_id', b.id).single()
  if (!other) return
  const { data: prof } = await b.sb.from('profiles').select('current_key_id').eq('id', other.user_id).single()
  const theirKey = prof?.current_key_id as string | null
  if (!theirKey) return
  const key = await conversationKey(b.privateJwk, await publicKey(b, theirKey), conv)
  const id = crypto.randomUUID()
  const { iv, ciphertext } = await encryptMessage(key, payload, messageAad(conv, b.id, id))
  const { error } = await b.sb.from('messages').insert({
    id, conversation_id: conv, sender_id: b.id, sender_key_id: b.keyId, recipient_key_id: theirKey, iv, ciphertext
  })
  if (error) throw new Error('Envoi impossible : ' + error.message)
}

const text = (body: string): MessagePayload => ({ t: 'text', body })

async function gif(query: string): Promise<MessagePayload | null> {
  const key = env('GIPHY_KEY')
  if (!key) return null
  const q = new URLSearchParams({ api_key: key, q: query || 'hello', limit: '10', rating: 'pg-13', lang: 'fr' })
  const res = await fetch(`https://api.giphy.com/v1/gifs/search?${q}`).catch(() => null)
  const list = res?.ok ? ((await res.json()).data as Array<{ title: string; images: { fixed_width: { url: string; width: string; height: string } } }>) : []
  const g = list[Math.floor(Math.random() * list.length)]
  if (!g) return null
  return { t: 'gif', body: g.title || 'GIF', gif: { url: g.images.fixed_width.url, w: Number(g.images.fixed_width.width) || 200, h: Number(g.images.fixed_width.height) || 150 } }
}

const HELP = [
  'Voici ce que je sais faire :',
  '• ping → je réponds pong',
  '• gif chat (ou n\'importe quel mot) → je t\'envoie un GIF',
  '• wizz → je te secoue',
  '• statut → je change de statut',
  '• n\'importe quoi d\'autre → je te le répète',
  'Tu peux aussi m\'envoyer un wizz, une photo ou un fichier :)'
].join('\n')

const STATUSES = ['online', 'busy', 'brb', 'away', 'phone', 'lunch']
const LABELS: Record<string, string> = { online: 'En ligne', busy: 'Occupé', brb: 'De retour dans une minute', away: 'Absent', phone: 'Au téléphone', lunch: 'Parti manger' }

/** Répond à un message reçu. */
async function onMessage(b: Bot, m: MessageRow): Promise<void> {
  if (m.sender_id === b.id) return
  await b.sb.rpc('mark_read', { conv: m.conversation_id })
  let p: MessagePayload
  try {
    if (m.recipient_key_id !== b.keyId) throw new Error('ancienne clé')
    const key = await conversationKey(b.privateJwk, await publicKey(b, m.sender_key_id), m.conversation_id)
    p = await decryptMessage(key, m.iv, m.ciphertext, messageAad(m.conversation_id, m.sender_id, m.id))
  } catch {
    await send(b, m.conversation_id, text('🔒 Je n\'ai pas réussi à déchiffrer ton message. Problème de clés ?'))
    return
  }
  await sleep(900)
  const c = m.conversation_id
  switch (p.t) {
    case 'nudge':
      await send(b, c, { t: 'nudge', body: '' })
      await sleep(600)
      await send(b, c, text('Hé ! Pas la peine de me secouer comme ça :D'))
      return
    case 'image':
      await send(b, c, text(`Jolie image ! Bien reçue : « ${p.body} » (${Math.round(p.size / 1024)} Ko) (y)`))
      return
    case 'file':
      await send(b, c, text(`Fichier bien reçu : « ${p.body} » (${Math.round(p.size / 1024)} Ko) 📎`))
      return
    case 'gif': {
      const back = await gif(p.body || 'reaction')
      await send(b, c, back ?? text('Joli GIF ! :D'))
      return
    }
  }
  const msg = String(p.body ?? '').trim()
  const low = msg.toLowerCase()
  if (/^(aide|help|\?)$/.test(low)) return send(b, c, text(HELP))
  if (low === 'ping') return send(b, c, text('pong 🏓'))
  if (low === 'wizz') return send(b, c, { t: 'nudge', body: '' })
  if (low.startsWith('gif')) {
    const g = await gif(msg.slice(3).trim())
    return send(b, c, g ?? text('Je n\'ai pas de GIF sous la main (clé GIPHY manquante côté bot).'))
  }
  if (low === 'statut' || low === 'status') {
    const s = STATUSES[Math.floor(Math.random() * STATUSES.length)]
    await b.sb.from('profiles').update({ status: s }).eq('id', b.id)
    return send(b, c, text(`Je passe en « ${LABELS[s]} ». Regarde ma pastille dans ta liste ;)`))
  }
  const smileys = [':)', ':D', ';)', '(y)', ':p']
  return send(b, c, text(`Tu as dit : « ${msg} » ${smileys[Math.floor(Math.random() * smileys.length)]}`))
}

/** Accepte une demande de contact et dit bonjour. */
async function onMember(b: Bot, r: MemberRow): Promise<void> {
  if (r.user_id !== b.id || r.state !== 'invited') return
  await b.sb.from('conversation_members').update({ state: 'joined' }).eq('conversation_id', r.conversation_id).eq('user_id', b.id)
  await sleep(1200)
  await send(b, r.conversation_id, text('Salut ! Je suis Papote Bot 🤖, ton contact de test. Écris « aide » pour voir ce que je sais faire :)'))
}

Deno.serve(async (req) => {
  const got = (req.headers.get('x-bot-secret') ?? '').trim()
  const want = env('BOT_HOOK_SECRET')
  if (req.method !== 'POST' || !want || got !== want) {
    console.log(`Refusé : méthode ${req.method}, secret reçu ${got.length} car. (${got.slice(0, 3)}…), attendu ${want.length} car. (${want.slice(0, 3)}…)`)
    return new Response('Non autorisé', { status: 401 })
  }
  try {
    const { table, record } = await req.json()
    const b = await bot()
    if (table === 'messages') await onMessage(b, record as MessageRow)
    else if (table === 'conversation_members') await onMember(b, record as MemberRow)
    return new Response('ok')
  } catch (e) {
    console.error(e)
    return new Response(String(e), { status: 500 })
  }
})
