import { decryptAttachment, type EncryptedFile } from '../logic/attachment'
import { sb } from './client'

export const ATTACHMENTS = 'attachments'
export const AVATARS = 'avatars'

const cache = new Map<string, Promise<string>>()

/** Downloads an attachment, decrypts it on this computer and returns a blob: URL (cached). */
export function attachmentUrl(path: string, file: Omit<EncryptedFile, 'url'>, mimetype?: string): Promise<string> {
  let p = cache.get(path)
  if (!p) {
    p = (async () => {
      const { data, error } = await sb().storage.from(ATTACHMENTS).download(path)
      if (error || !data) throw error ?? new Error('Fichier introuvable')
      const plain = await decryptAttachment(await data.arrayBuffer(), file)
      return URL.createObjectURL(new Blob([plain], { type: mimetype ?? '' }))
    })()
    cache.set(path, p)
    p.catch(() => cache.delete(path))
  }
  return p
}

/** Public URL of a profile picture (avatars are not secret, like on MSN). */
export function avatarUrl(path: string | null | undefined): string | undefined {
  return path ? sb().storage.from(AVATARS).getPublicUrl(path).data.publicUrl : undefined
}
