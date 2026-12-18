// Dialled calls — the pure half (no I/O, safe in the browser and in tests).
// Server I/O lives in lib/dialledcalls.ts; the page is the "Dialled" tab of
// /calls (packaging; ZeeDesk keeps its own screens).
//
// WHY THIS EXISTS: an agent's own outgoing calls were only ever visible one
// lead at a time, on that lead's timeline. An agent who rang twenty people in a
// shift had no single place to see who they rang, who picked up and for how
// long (agent complaint, 19 Dec 2026). Nothing new is stored for this list: it
// reads the crm_call rows the calling paths already write.
//
// HOW AN OUTGOING CALL IS STORED (several rows per CallSid, append-only):
//   • placed      — { sid, by: <agent email>, at, status: 'ringing', via: 'browser' }
//                   from /api/twilio/voice/dial (softphone, dial pad) or
//                   { sid, by, at, status: 'ringing' } from /api/leads/[id]/call
//                   (ring-my-mobile);
//   • ended       — { sid, by (carried forward), at, status: Twilio's word,
//                   duration } from /api/twilio/voice/status;
//   • recording   — { sid, by: '', at: '', status: '', recordingSid } from
//                   /api/twilio/voice/recording;
//   • logged      — { sid: 'manual-…', by, at, status, duration, manual: true,
//                   direction } from "Log a call" (one row, nothing to fold).
// There is no direction field on placed calls. What makes one OUTGOING is that
// a person is named in `by` (an email) and the status is not an inbound one —
// inbound rows are written with by '' (lib/missedcallcore.ts isInboundCall).
// A call logged by hand as INBOUND is excluded: the agent took it, not dialled.

import { parseCall, type CallEntry } from './call'
import { foldCall, isInboundCall } from './missedcallcore'

export type DialledOutcome = 'answered' | 'no-answer' | 'busy' | 'failed' | 'cancelled' | 'voicemail' | 'ringing' | 'unknown'

export const DIALLED_OUTCOME_LABEL: Record<DialledOutcome, string> = {
  answered: 'Answered',
  'no-answer': 'No answer',
  busy: 'Busy',
  failed: 'Failed',
  cancelled: 'Hung up before answer',
  voicemail: 'Left a voicemail',
  ringing: 'Ringing',
  unknown: 'No outcome recorded',
}

/** A placed call still 'ringing' after this long never reported back (the
 *  status webhook was lost); it is shown as "no outcome", not as live. */
export const RINGING_STALE_MS = 2 * 60 * 60_000

export interface DialledRaw {
  session_id: string
  site_id: string
  message: string
  created_at: string
}

export interface DialledCall {
  /** `${sessionId}|${sid}`: the same sid on two leads stays two rows. */
  key: string
  sid: string
  leadId: string
  siteId: string
  by: string
  at: string
  status: string
  duration: number
  recordingSid: string | null
  /** Logged by hand ("Log a call"), not placed through the phone line. */
  logged: boolean
  /** 'browser' = the dashboard softphone (dial pad included); 'phone' = the
   *  agent's own mobile was rung first; 'logged' = typed in afterwards. */
  via: 'browser' | 'phone' | 'logged'
}

const ms = (s: string | null | undefined): number => {
  const v = String(s ?? '')
  if (!v) return 0
  return Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(v) ? v : `${v}Z`) || 0
}

/** Is this folded call one a member dialled? */
export function isDialledCall(c: Pick<CallEntry, 'status' | 'by' | 'manual' | 'direction'>): boolean {
  if (!String(c.by ?? '').includes('@')) return false
  if (isInboundCall(c)) return false
  if (c.manual && c.direction === 'inbound') return false
  return true
}

export function dialledOutcome(c: Pick<DialledCall, 'status' | 'duration' | 'at'>, now: number = Date.now()): DialledOutcome {
  switch (c.status) {
    // Twilio's <Dial> 'completed' = the customer's leg was answered; 'talked'
    // is the hand-logged equivalent.
    case 'completed': case 'talked': case 'in-progress': return 'answered'
    case 'no-answer': return 'no-answer'
    case 'busy': return 'busy'
    case 'failed': case 'wrong-number': return 'failed'
    case 'canceled': return 'cancelled'
    case 'left-voicemail': return 'voicemail'
    case 'ringing': case 'queued': case 'initiated':
      return now - ms(c.at) < RINGING_STALE_MS ? 'ringing' : 'unknown'
    default: return 'unknown'
  }
}

/** Every crm_call row (any order) → one entry per dialled call whose time falls
 *  in [sinceMs, now], newest first. Rows fold by lead + CallSid in the order
 *  they were written, exactly as the record folds them: a blank field keeps
 *  what an earlier row said, so the recording row cannot blank the outcome. */
/** parseCall plus the one field it does not keep: `via`, which says the
 *  softphone placed the call. */
function parseDialledRow(message: string): (CallEntry & { via: string }) | null {
  const c = parseCall(message)
  if (!c) return null
  let via = ''
  try { const o = JSON.parse(message); if (typeof o?.via === 'string') via = o.via } catch { /* parseCall already accepted it */ }
  return { ...c, via }
}

export function foldDialled(rows: DialledRaw[], sinceMs: number): DialledCall[] {
  const ordered = [...rows].sort((a, b) => ms(a.created_at) - ms(b.created_at))
  const folded = new Map<string, { c: CallEntry; leadId: string; siteId: string; via: string; firstAt: string }>()
  for (const r of ordered) {
    const c = parseDialledRow(r.message)
    if (!c || !c.sid) continue
    const key = `${r.session_id}|${c.sid}`
    const prev = folded.get(key)
    folded.set(key, {
      c: foldCall(prev?.c, c),
      leadId: r.session_id,
      siteId: prev?.siteId || r.site_id,
      via: prev?.via || c.via || '',
      firstAt: prev?.firstAt || r.created_at,
    })
  }
  const out: DialledCall[] = []
  for (const [key, f] of folded) {
    const c = f.c
    if (!isDialledCall(c)) continue
    // The call's own time; a row that lost it falls back to when it was written.
    const at = c.at || f.firstAt
    const t = ms(at)
    if (!t || t < sinceMs) continue
    out.push({
      key, sid: c.sid, leadId: f.leadId, siteId: f.siteId,
      by: c.by.trim().toLowerCase(), at, status: c.status, duration: c.duration ?? 0,
      recordingSid: c.recordingSid ?? null,
      logged: c.manual === true,
      via: c.manual ? 'logged' : f.via === 'browser' ? 'browser' : 'phone',
    })
  }
  return out.sort((a, b) => ms(b.at) - ms(a.at))
}

/** Who sees which call. A standard member sees ONLY the calls they dialled,
 *  whatever the agent filter says (a tampered query string cannot widen it);
 *  an admin sees everyone's, or one agent's when `agent` is set. */
export function scopeDialled<T extends Pick<DialledCall, 'by'>>(
  calls: T[], viewer: { email: string; isAdmin: boolean }, agent?: string | null,
): T[] {
  const me = viewer.email.trim().toLowerCase()
  if (!viewer.isAdmin) return calls.filter((c) => c.by === me)
  const want = String(agent ?? '').trim().toLowerCase()
  return want ? calls.filter((c) => c.by === want) : calls
}

/** Counts for the KPI strip: how many, how many answered, minutes talked. */
export function dialledTotals(calls: Pick<DialledCall, 'status' | 'duration' | 'at'>[], now: number = Date.now()) {
  let answered = 0, seconds = 0
  for (const c of calls) {
    if (dialledOutcome(c, now) === 'answered') { answered++; seconds += c.duration || 0 }
  }
  return { calls: calls.length, answered, seconds }
}
