import type { MatrixClient } from 'matrix-js-sdk'
import { decryptAttachment, type EncryptedFile } from '../logic/attachment'

const cache = new Map<string, Promise<string>>()

/** Downloads (authenticated media), decrypts if needed and returns a blob: URL. Cached per mxc + size. */
export function mediaUrl(
  client: MatrixClient,
  mxc: string,
  opts: { file?: Omit<EncryptedFile, 'url'>; mimetype?: string; thumb?: number } = {}
): Promise<string> {
  const key = `${mxc}|${opts.thumb ?? 0}`
  let p = cache.get(key)
  if (!p) {
    p = (async () => {
      // Encrypted files can't be thumbnailed server-side.
      const thumb = opts.file ? undefined : opts.thumb
      const http = client.mxcUrlToHttp(mxc, thumb, thumb, thumb ? 'scale' : undefined, false, true, true)
      if (!http) throw new Error('Média introuvable')
      const res = await fetch(http, { headers: { Authorization: `Bearer ${client.getAccessToken()}` } })
      if (!res.ok) throw new Error(`Téléchargement impossible (${res.status})`)
      let data = await res.arrayBuffer()
      if (opts.file) data = await decryptAttachment(data, opts.file)
      return URL.createObjectURL(new Blob([data], { type: opts.mimetype ?? res.headers.get('content-type') ?? '' }))
    })()
    cache.set(key, p)
    p.catch(() => cache.delete(key))
  }
  return p
}
