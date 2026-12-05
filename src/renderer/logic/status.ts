/** Papote statuses, and how "online" is decided from the last heartbeat. */

export type Status = 'online' | 'busy' | 'brb' | 'away' | 'phone' | 'lunch' | 'offline'

export const STATUS_LABELS: Record<Status, string> = {
  online: 'En ligne',
  busy: 'Occupé',
  brb: 'De retour dans une minute',
  away: 'Absent',
  phone: 'Au téléphone',
  lunch: 'Parti manger',
  offline: 'Hors ligne'
}

/** Statuses the user can pick; "offline" here means "Apparaître hors ligne". */
export const SELECTABLE: Status[] = ['online', 'busy', 'brb', 'away', 'phone', 'lunch', 'offline']

/** Papote sends a heartbeat every minute; without one for this long, the contact is offline. */
export const HEARTBEAT_MS = 60_000
export const OFFLINE_AFTER_MS = 150_000

export function isStatus(v: unknown): v is Status {
  return typeof v === 'string' && v in STATUS_LABELS
}

/** What to show for a contact: their chosen status, unless Papote isn't running on their side. */
export function effectiveStatus(status: unknown, lastSeen: string | number | undefined, now = Date.now()): Status {
  const seen = typeof lastSeen === 'string' ? Date.parse(lastSeen) : lastSeen
  if (!seen || Number.isNaN(seen) || now - seen > OFFLINE_AFTER_MS) return 'offline'
  return isStatus(status) ? status : 'online'
}

/** Ordering used inside a group: available first, then busy/away-ish, then offline. */
export function statusRank(s: Status): number {
  return s === 'online' ? 0 : s === 'offline' ? 2 : 1
}
