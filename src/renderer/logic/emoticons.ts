/**
 * Text emoticon codes → emoticon ids. Codes travel as plain text (so other Matrix clients see
 * ":)"), and Papote swaps them for its own drawings only when displaying.
 */
export const EMOTICONS: Record<string, string> = {
  ':)': 'smile',
  ':-)': 'smile',
  ':D': 'grin',
  ':-D': 'grin',
  ';)': 'wink',
  ';-)': 'wink',
  ':(': 'sad',
  ':-(': 'sad',
  ':P': 'tongue',
  ':-P': 'tongue',
  ':p': 'tongue',
  ':O': 'surprised',
  ':o': 'surprised',
  ":'(": 'cry',
  ':@': 'angry',
  '(H)': 'cool',
  '(h)': 'cool',
  ':$': 'blush',
  '(L)': 'heart',
  '(l)': 'heart',
  '(U)': 'brokenheart',
  '(u)': 'brokenheart',
  '(Y)': 'thumbsup',
  '(y)': 'thumbsup',
  '(N)': 'thumbsdown',
  '(n)': 'thumbsdown',
  '(*)': 'star',
  '(S)': 'moon',
  '(#)': 'sun',
  '(F)': 'flower',
  '(f)': 'flower',
  '(^)': 'cake',
  '(G)': 'gift',
  '(g)': 'gift',
  '(C)': 'coffee',
  '(c)': 'coffee',
  '(K)': 'kiss',
  '(k)': 'kiss'
}

export type Token = { type: 'text'; text: string } | { type: 'emo'; id: string; code: string }

// Longest codes first so ":-)" wins over ":)".
const codes = Object.keys(EMOTICONS).sort((a, b) => b.length - a.length)
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const pattern = new RegExp(codes.map(escape).join('|'), 'g')

/** Splits a message into text and emoticon tokens. Codes glued to letters/digits (e.g. "http://x:D") are left as text. */
export function tokenize(text: string): Token[] {
  const out: Token[] = []
  let last = 0
  for (const m of text.matchAll(pattern)) {
    const start = m.index
    const end = start + m[0].length
    const before = text[start - 1]
    const after = text[end]
    const glued = (before !== undefined && /[\p{L}\p{N}/]/u.test(before)) || (after !== undefined && /[\p{L}\p{N}]/u.test(after))
    if (glued) continue
    if (start > last) out.push({ type: 'text', text: text.slice(last, start) })
    out.push({ type: 'emo', id: EMOTICONS[m[0]], code: m[0] })
    last = end
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) })
  return out
}

/** One representative code per emoticon, for the picker. */
export function pickerCodes(): Array<{ id: string; code: string }> {
  const seen = new Set<string>()
  const list: Array<{ id: string; code: string }> = []
  for (const [code, id] of Object.entries(EMOTICONS)) {
    if (seen.has(id)) continue
    seen.add(id)
    list.push({ id, code })
  }
  return list
}
