/** The nudge ("wizz"): one per interval per conversation, both ways. */
export const NUDGE_INTERVAL_MS = 10_000

/** Allows one nudge per interval, per room. */
export class NudgeLimiter {
  private last = new Map<string, number>()
  private readonly intervalMs: number
  constructor(intervalMs = NUDGE_INTERVAL_MS) {
    this.intervalMs = intervalMs
  }

  tryTake(roomId: string, now = Date.now()): boolean {
    const prev = this.last.get(roomId)
    if (prev !== undefined && now - prev < this.intervalMs) return false
    this.last.set(roomId, now)
    return true
  }

  remainingMs(roomId: string, now = Date.now()): number {
    const prev = this.last.get(roomId)
    return prev === undefined ? 0 : Math.max(0, this.intervalMs - (now - prev))
  }
}
