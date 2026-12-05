import { describe, expect, it } from 'vitest'
import { tokenize, pickerCodes } from '../src/renderer/logic/emoticons'
import { effectiveStatus } from '../src/renderer/logic/status'
import { groupContacts, isEmail, moveToGroup, OTHER_GROUP, type Contact } from '../src/renderer/logic/contacts'
import { NudgeLimiter } from '../src/renderer/logic/nudge'
import { decryptAttachment, encryptAttachment } from '../src/renderer/logic/attachment'

describe('emoticons', () => {
  it('replaces codes and prefers the longest one', () => {
    expect(tokenize('salut :-) ça va :D')).toEqual([
      { type: 'text', text: 'salut ' },
      { type: 'emo', id: 'smile', code: ':-)' },
      { type: 'text', text: ' ça va ' },
      { type: 'emo', id: 'grin', code: ':D' }
    ])
  })
  it('leaves codes glued to words alone', () => {
    expect(tokenize('http://x.fr/a:D')).toEqual([{ type: 'text', text: 'http://x.fr/a:D' }])
    expect(tokenize('Note:Pas')).toEqual([{ type: 'text', text: 'Note:Pas' }])
  })
  it('handles parenthesised codes and empty text', () => {
    expect(tokenize('(y)')).toEqual([{ type: 'emo', id: 'thumbsup', code: '(y)' }])
    expect(tokenize('')).toEqual([])
  })
  it('lists each emoticon once in the picker', () => {
    const ids = pickerCodes().map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('status', () => {
  const now = Date.parse('2026-12-04T21:00:00Z')
  it('shows the chosen status while the heartbeat is fresh', () => {
    expect(effectiveStatus('busy', '2026-12-04T20:59:00Z', now)).toBe('busy')
    expect(effectiveStatus('lunch', now - 10_000, now)).toBe('lunch')
    expect(effectiveStatus('garbage', now, now)).toBe('online')
  })
  it('turns offline without a heartbeat, or when appearing offline', () => {
    expect(effectiveStatus('online', '2026-12-04T20:55:00Z', now)).toBe('offline')
    expect(effectiveStatus('offline', now, now)).toBe('offline')
    expect(effectiveStatus('online', undefined, now)).toBe('offline')
    expect(effectiveStatus('online', 'not a date', now)).toBe('offline')
  })
})

const contact = (userId: string, status: Contact['status'], name = userId): Contact => ({
  userId, roomId: 'conv-' + userId, email: userId + '@x.fr', name, status, personalMessage: '', unread: 0
})

describe('contacts', () => {
  it('groups and sorts contacts, ungrouped last', () => {
    const list = [contact('@a:x', 'offline', 'Alice'), contact('@b:x', 'online', 'Bob'), contact('@c:x', 'busy', 'Chloé')]
    const groups = groupContacts(list, { groups: [{ name: 'Amis', userIds: ['@a:x', '@b:x', '@ghost:x'] }] })
    expect(groups.map((g) => [g.name, g.contacts.map((c) => c.name), g.online])).toEqual([
      ['Amis', ['Bob', 'Alice'], 1],
      [OTHER_GROUP, ['Chloé'], 1]
    ])
  })
  it('moves contacts between groups', () => {
    const g = moveToGroup({ groups: [{ name: 'A', userIds: ['@u:x'] }] }, '@u:x', 'B')
    expect(g).toEqual({ groups: [{ name: 'A', userIds: [] }, { name: 'B', userIds: ['@u:x'] }] })
    expect(moveToGroup(g, '@u:x', null)).toEqual({ groups: [{ name: 'A', userIds: [] }, { name: 'B', userIds: [] }] })
  })
  it('validates e-mail addresses', () => {
    expect(isEmail(' bob@exemple.fr ')).toBe(true)
    expect(isEmail('bob')).toBe(false)
    expect(isEmail('@bob:matrix.org')).toBe(false)
  })
})

describe('nudge', () => {
  it('rate-limits per room', () => {
    const l = new NudgeLimiter(10_000)
    expect(l.tryTake('!a', 0)).toBe(true)
    expect(l.tryTake('!a', 5_000)).toBe(false)
    expect(l.tryTake('!b', 5_000)).toBe(true)
    expect(l.remainingMs('!a', 6_000)).toBe(4_000)
    expect(l.tryTake('!a', 10_000)).toBe(true)
  })
})

describe('encrypted attachments', () => {
  it('round-trips and rejects tampering', async () => {
    const plain = new TextEncoder().encode('bonjour Papote').buffer
    const { data, info } = await encryptAttachment(plain)
    expect(new Uint8Array(data)).not.toEqual(new Uint8Array(plain))
    expect(new TextDecoder().decode(await decryptAttachment(data, info))).toBe('bonjour Papote')
    const tampered = new Uint8Array(data.slice(0))
    tampered[0] ^= 1
    await expect(decryptAttachment(tampered.buffer, info)).rejects.toThrow()
  })
})
