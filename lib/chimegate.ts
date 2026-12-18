// The one rule the dashboard's alert sounds pass through, packaging + ZeeDesk
// (ported from WizPack 2195644 on 18 Dec 2026; sports is not gated and rings as
// before). Pure, so scripts/chimegate.test.ts can prove it.
//
// It makes NO network request and owns NO timer: it only judges the lists the
// existing polls already fetched (visitors, conversations, task count). Do not
// add a poll or a clock here.
//
// Every sound is asked for with the EVENTS it is about, as stable keys:
//   v:<session id>              a visitor arrived on a site
//   m:<session id>:<last_at>    a visitor wrote a message
//   p:<session id>              a visitor asked for a person
//   r:<lead id>:<at>            a customer replied by email
//   w#<count>@<2-minute bucket> the WhatsApp waiting count rose
// The ledger (localStorage `zee-chime-ledger` / `zd-chime-ledger`, shared by every tab of the
// browser) remembers which keys have already rung, so:
//   • one event rings once per browser, however many tabs see it and however
//     many pollers (dashboard, reply bell) notice it;
//   • a visitor who drops out of the 60-second live window for one missed
//     ping and comes back is not a new arrival;
//   • several events in the same moment are ONE sound: after a sound, new
//     events for CHIME_GAP_MS are marked as heard without ringing again.

/** Debounce: one sound covers everything new within this window. Longer than
 *  the reply bell (2.7 s), shorter than the 5 s visitor poll. */
export const CHIME_GAP_MS = 4000
/** How long an event key is remembered. A live session is capped at a few
 *  hours and a new visit gets a new session id, so 6 hours covers it. */
export const CHIME_KEY_TTL_MS = 6 * 60 * 60 * 1000
/** Upper bound on remembered keys, newest kept (busy day: a few hundred). */
export const CHIME_MAX_KEYS = 3000
/** Upper bound on events a tab holds back while it cannot play sound. */
export const CHIME_MAX_PENDING = 200

export interface ChimeLedger {
  /** When the last sound was played (ms). */
  last: number
  /** Event key -> when it was first heard (ms). */
  keys: Record<string, number>
}

export const emptyLedger = (): ChimeLedger => ({ last: 0, keys: {} })

export function parseLedger(raw: string | null | undefined): ChimeLedger {
  if (!raw) return emptyLedger()
  try {
    const o = JSON.parse(raw)
    const keys: Record<string, number> = {}
    if (o && typeof o.keys === 'object' && o.keys) {
      for (const [k, v] of Object.entries(o.keys)) if (typeof v === 'number' && Number.isFinite(v)) keys[k] = v
    }
    return { last: typeof o?.last === 'number' && Number.isFinite(o.last) ? o.last : 0, keys }
  } catch { return emptyLedger() }
}

function prune(keys: Record<string, number>, now: number): Record<string, number> {
  const live = Object.entries(keys).filter(([, t]) => now - t < CHIME_KEY_TTL_MS && t <= now + 60_000)
  if (live.length > CHIME_MAX_KEYS) live.sort((a, b) => b[1] - a[1]).length = CHIME_MAX_KEYS
  return Object.fromEntries(live)
}

export interface ChimeDecision {
  /** Play a sound now. */
  ring: boolean
  /** The keys this call heard for the first time (empty = nothing new). */
  fresh: string[]
  /** The ledger to store. */
  next: ChimeLedger
}

/**
 * Decide whether `keys` make a sound now. Keys already in the ledger are old
 * news; if none is new, nothing rings. New keys are recorded either way, and
 * ring only when the last sound is at least `gap` ms ago (leading-edge
 * debounce: the first event of a burst rings at once, the rest are covered).
 */
export function decideChime(ledger: ChimeLedger, keys: readonly string[], now: number, gap = CHIME_GAP_MS): ChimeDecision {
  const known = prune(ledger.keys, now)
  const fresh: string[] = []
  for (const k of keys) {
    if (!k || k in known || fresh.includes(k)) continue
    fresh.push(k)
  }
  if (!fresh.length) return { ring: false, fresh, next: { last: ledger.last, keys: known } }
  for (const k of fresh) known[k] = now
  // A clock that went backwards (ledger from the future) must not mute forever.
  const since = now - ledger.last
  const ring = since >= gap || since < 0
  return { ring, fresh, next: { last: ring ? now : ledger.last, keys: known } }
}

/** Keys not yet in the ledger (what a held-back tab still owes a sound for). */
export function unheard(ledger: ChimeLedger, keys: readonly string[], now: number): string[] {
  const known = prune(ledger.keys, now)
  return [...new Set(keys.filter((k) => k && !(k in known)))]
}

/** Add events a tab could not ring for yet (sound blocked); bounded, newest kept. */
export function addPending(pending: readonly string[], keys: readonly string[]): string[] {
  const out = [...pending]
  for (const k of keys) if (k && !out.includes(k)) out.push(k)
  return out.length > CHIME_MAX_PENDING ? out.slice(out.length - CHIME_MAX_PENDING) : out
}

export interface VisitorStep {
  /** Session ids that are new since the last good poll (empty on the first look). */
  arrivals: string[]
  /** What to remember for the next poll. */
  known: Set<string> | null
}

/**
 * One poll of the live-visitor list, as the caller already fetched it.
 * `incoming` null = the poll failed: nothing changes (it used to stand in an
 * empty list, so the next good poll rang for every visitor on every site).
 * `known` null = the first good look: seeded silently, nothing is an arrival.
 */
export function visitorStep(known: Set<string> | null, incoming: readonly string[] | null): VisitorStep {
  if (!incoming) return { arrivals: [], known }
  const ids = [...new Set(incoming.filter(Boolean))]
  if (!known) return { arrivals: [], known: new Set(ids) }
  return { arrivals: ids.filter((id) => !known.has(id)), known: new Set(ids) }
}

/** The ids in a /api/visitor/active body, or null when the body is not a good list. */
export function visitorIdsOf(body: unknown): string[] | null {
  const v = (body as { visitors?: unknown } | null)?.visitors
  if (!Array.isArray(v)) return null
  return v.map((x) => (x as { session_id?: unknown })?.session_id).filter((s): s is string => typeof s === 'string' && !!s)
}

/** The 2-minute bucket used by count-only events (WhatsApp waiting count). */
export const countKey = (prefix: string, n: number, now: number) => `${prefix}#${n}@${Math.floor(now / 120_000)}`

/**
 * Browser side: judge `keys` against the shared ledger in localStorage and
 * call `play` at most once. Returns whether it played. Storage that cannot be
 * read or written (private mode) falls back to ringing, as before the gate.
 */
export function ringOnce(storageKey: string, keys: readonly string[], play: () => void, now = Date.now()): boolean {
  let ledger = emptyLedger()
  try { ledger = parseLedger(localStorage.getItem(storageKey)) } catch { play(); return true }
  const d = decideChime(ledger, keys, now)
  try { localStorage.setItem(storageKey, JSON.stringify(d.next)) } catch { /* full or blocked: still decide */ }
  if (d.ring) play()
  return d.ring
}
