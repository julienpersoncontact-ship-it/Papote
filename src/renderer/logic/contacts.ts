import { statusRank, type Status } from './status'

/** The user's contact groups, kept privately in Supabase (user_private.groups). */
export interface GroupsContent {
  groups: Array<{ name: string; userIds: string[] }>
}

export interface Contact {
  userId: string
  /** The conversation with this contact. */
  roomId: string
  email: string
  name: string
  status: Status
  personalMessage: string
  avatarUrl?: string
  unread: number
}

export interface ContactGroup {
  name: string
  contacts: Contact[]
  online: number
}

export const OTHER_GROUP = 'Autres contacts'

/** Groups contacts in the order of the user's groups, with ungrouped contacts last. */
export function groupContacts(contacts: Contact[], groups: GroupsContent | undefined): ContactGroup[] {
  const byUser = new Map(contacts.map((c) => [c.userId, c]))
  const placed = new Set<string>()
  const result: ContactGroup[] = []
  const sort = (list: Contact[]): Contact[] =>
    list.sort((a, b) => statusRank(a.status) - statusRank(b.status) || a.name.localeCompare(b.name, 'fr'))

  for (const g of groups?.groups ?? []) {
    const members = g.userIds.map((u) => byUser.get(u)).filter((c): c is Contact => !!c)
    members.forEach((c) => placed.add(c.userId))
    result.push({ name: g.name, contacts: sort(members), online: members.filter((c) => c.status !== 'offline').length })
  }
  const rest = contacts.filter((c) => !placed.has(c.userId))
  if (rest.length || result.length === 0) {
    result.push({ name: OTHER_GROUP, contacts: sort(rest), online: rest.filter((c) => c.status !== 'offline').length })
  }
  return result
}

/** Moves a user into a group (removing it from any other); groupName null means "no group". */
export function moveToGroup(groups: GroupsContent | undefined, userId: string, groupName: string | null): GroupsContent {
  const list = (groups?.groups ?? []).map((g) => ({ name: g.name, userIds: g.userIds.filter((u) => u !== userId) }))
  if (groupName) {
    const target = list.find((g) => g.name === groupName)
    if (target) target.userIds.push(userId)
    else list.push({ name: groupName, userIds: [userId] })
  }
  return { groups: list }
}

/** A loose e-mail check, enough to catch typos before asking the server. */
export function isEmail(s: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.trim())
}
