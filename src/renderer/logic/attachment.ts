/**
 * Matrix encrypted attachments (spec: "Sending encrypted attachments"): AES-256-CTR with a
 * random key and IV whose low 64 bits are zero, plus a SHA-256 of the ciphertext.
 */
export interface EncryptedFile {
  url: string
  key: { kty: 'oct'; key_ops: string[]; alg: 'A256CTR'; k: string; ext: true }
  iv: string
  hashes: { sha256: string }
  v: 'v2'
}

const b64 = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/=+$/, '')
}
const unb64 = (s: string): Uint8Array<ArrayBuffer> => {
  const norm = s.replace(/-/g, '+').replace(/_/g, '/')
  const pad = norm + '='.repeat((4 - (norm.length % 4)) % 4)
  return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0))
}

export async function encryptAttachment(plain: ArrayBuffer): Promise<{ data: ArrayBuffer; info: Omit<EncryptedFile, 'url'> }> {
  const iv = new Uint8Array(16)
  crypto.getRandomValues(iv.subarray(0, 8))
  const key = await crypto.subtle.generateKey({ name: 'AES-CTR', length: 256 }, true, ['encrypt', 'decrypt'])
  const jwk = await crypto.subtle.exportKey('jwk', key)
  const data = await crypto.subtle.encrypt({ name: 'AES-CTR', counter: iv, length: 64 }, key, plain)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return {
    data,
    info: {
      key: { kty: 'oct', key_ops: ['encrypt', 'decrypt'], alg: 'A256CTR', k: jwk.k!, ext: true },
      iv: b64(iv),
      hashes: { sha256: b64(hash) },
      v: 'v2'
    }
  }
}

export async function decryptAttachment(cipher: ArrayBuffer, info: Omit<EncryptedFile, 'url'>): Promise<ArrayBuffer> {
  const expected = info.hashes?.sha256
  if (!expected) throw new Error('Pièce jointe sans empreinte')
  const actual = b64(await crypto.subtle.digest('SHA-256', cipher))
  if (actual !== expected.replace(/=+$/, '')) throw new Error('Empreinte de la pièce jointe invalide')
  const key = await crypto.subtle.importKey('jwk', { ...info.key, key_ops: ['encrypt', 'decrypt'] }, { name: 'AES-CTR' }, false, ['decrypt'])
  return crypto.subtle.decrypt({ name: 'AES-CTR', counter: unb64(info.iv), length: 64 }, key, cipher)
}
