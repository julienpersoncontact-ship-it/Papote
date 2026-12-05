import { AutoDiscovery, createClient, OAuth2, type MatrixClient } from 'matrix-js-sdk'
import type { StoredSession } from '../../shared/ipc'
import { papote } from '../platform'

const DEVICE_NAME = 'Papote (Windows)'
// Shown on the server's consent page. Must be https; localhost is honest for a local desktop app.
const CLIENT_URI = 'https://localhost/papote'

/** Resolves "matrix.org" or "https://…" to the homeserver base URL via .well-known. */
export async function resolveHomeserver(input: string): Promise<string> {
  const raw = input.trim().replace(/\/+$/, '')
  if (/^https?:\/\//i.test(raw)) return raw
  const cfg = await AutoDiscovery.findClientConfig(raw)
  const hs = cfg['m.homeserver']
  if (hs?.base_url && (hs.state === AutoDiscovery.SUCCESS || hs.state === AutoDiscovery.PROMPT)) return hs.base_url.replace(/\/+$/, '')
  return `https://${raw}`
}

export interface LoginOptions {
  password: boolean
  oauth: boolean
}

/** Which login methods the homeserver offers. OAuth-native servers (MAS) may still list a compat password flow. */
export async function loginOptions(baseUrl: string): Promise<LoginOptions> {
  const c = createClient({ baseUrl })
  const [flows, oauth] = await Promise.all([
    c.loginFlows().catch(() => ({ flows: [] })),
    c.getAuthMetadata().then(() => true, () => false)
  ])
  return { password: flows.flows.some((f) => f.type === 'm.login.password'), oauth }
}

export async function loginWithPassword(baseUrl: string, user: string, password: string): Promise<StoredSession> {
  const c = createClient({ baseUrl })
  const res = await c.loginRequest({
    type: 'm.login.password',
    identifier: { type: 'm.id.user', user: user.trim() },
    password,
    initial_device_display_name: DEVICE_NAME
  })
  return { baseUrl, userId: res.user_id, deviceId: res.device_id, accessToken: res.access_token, refreshToken: res.refresh_token }
}

function randomDeviceId(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => alphabet[b % 26]).join('')
}

/** OAuth 2.0 authorization-code flow with PKCE and a loopback redirect, opened in the system browser. */
export async function loginWithOAuth(baseUrl: string): Promise<StoredSession> {
  const tmp = createClient({ baseUrl })
  const metadata = await tmp.getAuthMetadata()
  const redirectUri = await papote.oauthPrepare()
  const clientId = await OAuth2.registerClient(metadata, {
    client_name: 'Papote',
    client_uri: CLIENT_URI,
    application_type: 'native',
    redirect_uris: [redirectUri]
  })
  const deviceId = randomDeviceId()
  const oauth = new OAuth2(metadata, { clientId, deviceId })
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
  const url = await oauth.generateAuthorizationCodeGrantUrl(state, redirectUri, 'query')
  const query = new URLSearchParams(await papote.oauthAuthorize(url))
  if (query.get('error')) throw new Error(query.get('error_description') ?? query.get('error')!)
  if (query.get('state') !== state) throw new Error('Réponse de connexion inattendue (state)')
  const tokens = await oauth.completeAuthorizationCodeGrant(query.get('code') ?? '', redirectUri)
  const who = await createClient({ baseUrl, accessToken: tokens.access_token }).whoami()
  return {
    baseUrl,
    userId: who.user_id,
    deviceId: who.device_id ?? deviceId,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    oauthClientId: clientId
  }
}

/** Builds the long-lived client for a stored session; refreshed tokens are written back to disk. */
export function buildClient(session: StoredSession, cryptoCallbacks: Parameters<typeof createClient>[0]['cryptoCallbacks']): MatrixClient {
  let current = session
  const metaClient = createClient({ baseUrl: session.baseUrl })
  return createClient({
    baseUrl: session.baseUrl,
    userId: session.userId,
    deviceId: session.deviceId,
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    timelineSupport: true,
    cryptoCallbacks,
    ...(session.refreshToken
      ? {
          onTokenRefresh: (t: { accessToken: string; refreshToken?: string }) => {
            current = { ...current, accessToken: t.accessToken, refreshToken: t.refreshToken ?? current.refreshToken }
            void papote.session.save(current)
          },
          ...(session.oauthClientId
            ? {
                oauth2ClientConfig: { clientId: session.oauthClientId, deviceId: session.deviceId },
                authMetadataCallback: () => metaClient.getAuthMetadata()
              }
            : {})
        }
      : {})
  })
}
