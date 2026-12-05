import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { StoredIdentity, StoredSession } from '../../shared/ipc'
import { SUPABASE_KEY, SUPABASE_URL } from '../config'
import { IS_WEB, papote } from '../platform'

/**
 * Everything Papote keeps on disk lives in one file encrypted by Windows (see main/index.ts):
 * Supabase Auth's tokens and this device's private encryption key.
 */
class SessionStore {
  private data: StoredSession = { auth: {} }
  private saving: Promise<void> = Promise.resolve()

  async load(): Promise<void> {
    const saved = await papote.session.load()
    this.data = saved && typeof saved.auth === 'object' ? saved : { auth: {} }
  }

  private persist(): Promise<void> {
    const snapshot = structuredClone(this.data)
    this.saving = this.saving.then(() => papote.session.save(snapshot)).catch(() => {})
    return this.saving
  }

  /** Storage adapter handed to Supabase Auth. */
  readonly authStorage = {
    getItem: (key: string): string | null => this.data.auth[key] ?? null,
    setItem: (key: string, value: string): Promise<void> => {
      this.data.auth[key] = value
      return this.persist()
    },
    removeItem: (key: string): Promise<void> => {
      delete this.data.auth[key]
      return this.persist()
    }
  }

  identity(userId: string): StoredIdentity | undefined {
    return this.data.identity?.userId === userId ? this.data.identity : undefined
  }

  setIdentity(identity: StoredIdentity): Promise<void> {
    this.data.identity = identity
    return this.persist()
  }

  /** Logging out forgets the tokens but keeps this computer's encryption key. */
  async clearAuth(): Promise<void> {
    this.data = { auth: {}, identity: this.data.identity }
    await this.persist()
  }
}

export const store = new SessionStore()

let client: SupabaseClient | null = null

/** The single Supabase client, shared by every Papote window. */
export function sb(): SupabaseClient {
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: {
        storage: store.authStorage,
        storageKey: 'papote-auth',
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        // Web: Google sends the user back to the page with ?code=…, exchanged automatically at startup.
        detectSessionInUrl: IS_WEB
      }
    })
  }
  return client
}

// ---------- sign-in ----------

/** The page itself, without hash or query: where Google sends web users back. */
export function webRedirectUrl(): string {
  return location.origin + location.pathname
}

/**
 * Google sign-in. Desktop: in the system browser, back to Papote through a local redirect (PKCE);
 * resolves once signed in (true). Web: the page leaves for Google and comes back signed in (false).
 */
export async function loginWithGoogle(): Promise<boolean> {
  if (IS_WEB) {
    const { error } = await sb().auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: webRedirectUrl(), queryParams: { prompt: 'select_account' } }
    })
    if (error) throw error
    return false
  }
  const redirectTo = await papote.oauthPrepare()
  const { data, error } = await sb().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } }
  })
  if (error) throw error
  const query = new URLSearchParams(await papote.oauthAuthorize(data.url))
  const failure = query.get('error_description') ?? query.get('error')
  if (failure) throw new Error(failure)
  const code = query.get('code')
  if (!code) throw new Error('Réponse de connexion inattendue.')
  const res = await sb().auth.exchangeCodeForSession(code)
  if (res.error) throw res.error
  return true
}

export async function loginWithPassword(email: string, password: string): Promise<void> {
  const { error } = await sb().auth.signInWithPassword({ email: email.trim(), password })
  if (error) throw error
}

/** Returns true when the account is ready, false when the e-mail must be confirmed first. */
export async function signUp(email: string, password: string, name: string): Promise<boolean> {
  const { data, error } = await sb().auth.signUp({
    email: email.trim(),
    password,
    options: { data: { full_name: name.trim() || email.trim().split('@')[0] } }
  })
  if (error) throw error
  return !!data.session
}

// ---------- codes received by e-mail ----------
// Supabase's e-mail templates are set to show a code ({{ .Token }}) instead of a link,
// so everything happens inside Papote (see GUIDE-SUPABASE.md, step 4).

/** Confirms a new account with the code received by e-mail; the user is then signed in. */
export async function confirmSignup(email: string, code: string): Promise<void> {
  const { error } = await sb().auth.verifyOtp({ email: email.trim(), token: code.replace(/\s/g, ''), type: 'signup' })
  if (error) throw error
}

export async function resendSignupCode(email: string): Promise<void> {
  const { error } = await sb().auth.resend({ type: 'signup', email: email.trim() })
  if (error) throw error
}

/** Sends a code to reset the password. */
export async function sendPasswordReset(email: string): Promise<void> {
  const { error } = await sb().auth.resetPasswordForEmail(email.trim())
  if (error) throw error
}

/** Checks the reset code, then sets the new password; the user is then signed in. */
export async function resetPassword(email: string, code: string, newPassword: string): Promise<void> {
  const verified = await sb().auth.verifyOtp({ email: email.trim(), token: code.replace(/\s/g, ''), type: 'recovery' })
  if (verified.error) throw verified.error
  const { error } = await sb().auth.updateUser({ password: newPassword })
  if (error) throw error
}

// ---------- errors ----------

const KNOWN_ERRORS: Array<[RegExp, string]> = [
  [/invalid login credentials/i, 'Adresse e-mail ou mot de passe incorrect.'],
  [/email not confirmed/i, 'Confirme d’abord ton adresse e-mail : clique sur le lien reçu par mail.'],
  [/user already registered/i, 'Un compte existe déjà avec cette adresse. Connecte-toi.'],
  [/password should be at least (\d+)/i, 'Le mot de passe est trop court.'],
  [/rate limit|too many requests/i, 'Trop de tentatives. Attends un peu avant de réessayer.'],
  [/failed to fetch|network/i, 'Impossible de joindre le serveur. Vérifie ta connexion internet.'],
  [/provider is not enabled/i, 'La connexion Google n’est pas encore activée dans Supabase.'],
  [/token has expired|invalid.*(otp|token)|otp.*(expired|invalid)/i, 'Code incorrect ou expiré. Demande un nouveau code.'],
  [/new password should be different/i, 'Choisis un mot de passe différent de l’ancien.'],
  [/for security purposes.*after (\d+) seconds/i, 'Patiente une minute avant de redemander un code.']
]

export function describeError(e: unknown): string {
  const message =
    e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e)
  for (const [re, fr] of KNOWN_ERRORS) if (re.test(message)) return fr
  return message
}
