// "Missed — reply now": the client-safe half (types, parsing, the clear rule,
// the sort). Server I/O lives in lib/missedlead.ts.
//
// A lead ZeeOps failed to file on time (a Bcc'd enquiry, a Spam-folder email
// found days later) keeps its real created_at — billing months hang on it — so
// a date sort buries it under everything that arrived since. The pin lifts it
// to the top of the leads list until somebody writes to the customer.

export interface MissedPin {
  /** true = pinned; false = cleared by hand. Newest row per session wins. */
  on: boolean
  by: string
  at: string
  reason?: string
}

export const MISSED_LABEL = 'Missed — reply now'

export function parseMissedPin(message: string | null | undefined): MissedPin | null {
  if (!message) return null
  try {
    const o = JSON.parse(message)
    if (!o || typeof o.on !== 'boolean' || typeof o.at !== 'string' || !o.at) return null
    return {
      on: o.on, at: o.at, by: typeof o.by === 'string' ? o.by : '',
      ...(typeof o.reason === 'string' && o.reason ? { reason: o.reason } : {}),
    }
  } catch { return null }
}

const ms = (s: string) => Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`)

/** Still pinned: switched on and no email went to the customer after the pin
 *  was set. The first outbound email clears it — computed on read, so nothing
 *  has to remember to switch it off. */
export function pinStillOpen(pin: MissedPin | null | undefined, outboundAts: readonly string[]): boolean {
  if (!pin || !pin.on) return false
  const since = ms(pin.at)
  if (!Number.isFinite(since)) return false
  return !outboundAts.some((a) => ms(a) > since)
}

/** Pinned rows first; inside each half the order it came in is kept (stable —
 *  CLAUDE.md: list sorts must not shuffle under the cursor). */
export function missedFirst<T extends { missed?: { at: string } | null }>(list: readonly T[]): T[] {
  const pinned = list.filter((l) => l.missed)
  if (!pinned.length) return list as T[]
  return [...pinned, ...list.filter((l) => !l.missed)]
}
