import { describe, expect, it } from 'vitest'
import {
  conversationKey,
  decryptMessage,
  encryptMessage,
  generateIdentity,
  generateRecoveryKey,
  messageAad,
  normalizeRecoveryKey,
  safetyCode,
  sameKeyPair,
  unwrapPrivateKey,
  wrapPrivateKey
} from '../src/renderer/backend/e2ee'

describe('chiffrement de bout en bout', () => {
  it('lets two people read each other but not a third', async () => {
    const [alice, bob, eve] = await Promise.all([generateIdentity(), generateIdentity(), generateIdentity()])
    const conv = '3719433f-fad8-419d-aa65-5c1ffff291b1'
    const aad = messageAad(conv, 'alice', 'm1')
    const kA = await conversationKey(alice.privateJwk, bob.publicJwk, conv)
    const kB = await conversationKey(bob.privateJwk, alice.publicJwk, conv)
    const { iv, ciphertext } = await encryptMessage(kA, { t: 'text', body: 'Salut Bob :-)' }, aad)
    expect(ciphertext).not.toContain('Salut')
    expect(await decryptMessage(kB, iv, ciphertext, aad)).toEqual({ t: 'text', body: 'Salut Bob :-)' })

    const kE = await conversationKey(eve.privateJwk, alice.publicJwk, conv)
    await expect(decryptMessage(kE, iv, ciphertext, aad)).rejects.toThrow()
  })

  it('refuses a message moved to another conversation or message id', async () => {
    const [a, b] = await Promise.all([generateIdentity(), generateIdentity()])
    const k = await conversationKey(a.privateJwk, b.publicJwk, 'c1')
    const { iv, ciphertext } = await encryptMessage(k, { t: 'nudge', body: '' }, messageAad('c1', 'a', 'm1'))
    await expect(decryptMessage(k, iv, ciphertext, messageAad('c1', 'a', 'm2'))).rejects.toThrow()
    const other = await conversationKey(a.privateJwk, b.publicJwk, 'c2')
    await expect(decryptMessage(other, iv, ciphertext, messageAad('c1', 'a', 'm1'))).rejects.toThrow()
  })

  it('backs up the private key with the recovery key only', async () => {
    const id = await generateIdentity()
    const rk = generateRecoveryKey()
    expect(rk).toMatch(/^([A-HJ-NP-Z2-9]{5}-){5}[A-HJ-NP-Z2-9]{5}$/)
    const backup = await wrapPrivateKey(id.privateJwk, rk)
    const loose = rk.toLowerCase().replace(/-/g, ' ')
    const back = await unwrapPrivateKey(backup, loose)
    expect(sameKeyPair(back, id.publicJwk)).toBe(true)
    await expect(unwrapPrivateKey(backup, generateRecoveryKey())).rejects.toThrow('Clé de récupération incorrecte.')
    expect(normalizeRecoveryKey(' ab-cd ')).toBe('ABCD')
  })

  it('gives both people the same safety code', async () => {
    const [a, b, c] = await Promise.all([generateIdentity(), generateIdentity(), generateIdentity()])
    const ab = await safetyCode(a.publicJwk, b.publicJwk)
    expect(ab).toBe(await safetyCode(b.publicJwk, a.publicJwk))
    expect(ab).toMatch(/^\d{4} \d{4} \d{4} \d{4} \d{4} \d{4}$/)
    expect(ab).not.toBe(await safetyCode(a.publicJwk, c.publicJwk))
  })
})
