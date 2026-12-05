/** Contract between the renderer and the Electron main process (exposed as window.papote). */

/** This device's private encryption key, for one account. */
export interface StoredIdentity {
  userId: string
  /** Id of the matching row in the public_keys table. */
  keyId: string
  privateJwk: JsonWebKey
}

/** Everything Papote keeps on disk, encrypted by the OS (safeStorage). */
export interface StoredSession {
  /** Supabase Auth's own storage (tokens, PKCE verifier), key → value. */
  auth: Record<string, string>
  identity?: StoredIdentity
}

/**
 * Fixed port for the Google sign-in redirect. It must match the redirect URL allowed in
 * Supabase (Authentication > URL Configuration): http://127.0.0.1:47823/callback
 */
export const OAUTH_PORT = 47823

export interface ToastRequest {
  title: string
  body: string
  /** Conversation to open when the toast is clicked. */
  roomId?: string
}

export interface PapoteApi {
  session: {
    load(): Promise<StoredSession | null>
    save(session: StoredSession): Promise<void>
    clear(): Promise<void>
  }
  /** Starts the loopback HTTP listener for the OAuth redirect and returns its URI. */
  oauthPrepare(): Promise<string>
  /** Opens the authorization URL in the system browser and resolves with the redirect's query string. */
  oauthAuthorize(url: string): Promise<string>
  /** Shakes the conversation window of a room (the nudge). */
  shake(roomId: string): void
  /** Brings a conversation window to the front and flashes the taskbar. */
  attention(roomId: string): void
  toast(req: ToastRequest): void
  openExternal(url: string): void
  /** Called when a toast is clicked; the renderer opens that conversation. */
  onOpenRoom(cb: (roomId: string) => void): void
  /** Window name used by window.open for a room's conversation window. */
  convFrameName(roomId: string): string
}

export const CONV_PREFIX = 'conv:'
