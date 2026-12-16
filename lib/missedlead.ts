// "Missed — reply now" pin (owner, 16 Dec 2026): leads ZeeOps filed days late
// must sit at the TOP of the leads list until somebody answers them.
//
// Storage: a `crm_missed` control row { on, by, at, reason? } on the lead's
// session, and on its chat twin when it has one (the way lib/leadpriority.ts
// writes). Append-only, newest wins; on:false = cleared by hand. The pin also
// stops counting the moment an email goes to the customer after it was set —
// that is decided on read (pinStillOpen), so no sweep has to switch it off.
// created_at is never touched: billing months hang on it.

import { supabase, fetchAllPages, warnIfCapped } from './supabase'
import { writeControlRow } from './leadrecord'
import { CRM_MISSED_ROLE, CRM_NOTE_ROLE, type CrmNoteEntry } from './crm'
import { CRM_EMAIL_ROLE, parseCrmEmail } from './crmemail'
import { siblingSession } from './leadtier'
import { quoteSessionId } from './quoteintake'
import { parseMissedPin, pinStillOpen, type MissedPin } from './missedleadcore'

export * from './missedleadcore'

/** The one writer: the crm_missed row(s) + a CRM note for the timeline. */
export async function writeMissedPin(opts: {
  sessionId: string; siteId: string; on: boolean; by: string; reason?: string
}): Promise<{ error: string | null; pin: MissedPin }> {
  const at = new Date().toISOString()
  const pin: MissedPin = { on: opts.on, by: opts.by, at, ...(opts.reason ? { reason: opts.reason.slice(0, 300) } : {}) }
  const { error } = await writeControlRow({ sessionId: opts.sessionId, siteId: opts.siteId, role: CRM_MISSED_ROLE, at, message: JSON.stringify(pin) })
  if (error) return { error, pin }
  const sib = await siblingSession(opts.sessionId).catch(() => null)
  if (sib) await writeControlRow({ sessionId: sib, siteId: opts.siteId, role: CRM_MISSED_ROLE, at, message: JSON.stringify(pin) })
  const n: CrmNoteEntry = {
    id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    body: opts.on ? `Pinned: Missed — reply now${opts.reason ? ` (${opts.reason})` : ''}` : 'Missed-lead pin cleared',
    author: opts.by, at,
  }
  await writeControlRow({ sessionId: opts.sessionId, siteId: opts.siteId, role: CRM_NOTE_ROLE, at, message: JSON.stringify(n) })
  return { error: null, pin }
}

/** When each of these sessions last emailed the customer (send time). */
async function outboundAts(sessions: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (!sessions.length) return out
  for (let i = 0; i < sessions.length; i += 150) {
    const { data } = await supabase.from('chat_logs').select('session_id, message, created_at')
      .in('session_id', sessions.slice(i, i + 150)).eq('role', CRM_EMAIL_ROLE).limit(1000)
    for (const r of data ?? []) {
      const e = parseCrmEmail(r.message)
      if (!e) continue
      const list = out.get(r.session_id) ?? []
      list.push(e.at || String(r.created_at))
      out.set(r.session_id, list)
    }
  }
  return out
}

/**
 * Every session on these sites whose pin is still open. A pin written to a
 * lead and its chat twin shares one `at`; an email on EITHER record clears
 * both, so the pair can never disagree.
 */
export async function openMissedPins(siteIds: string[]): Promise<Map<string, MissedPin>> {
  const result = new Map<string, MissedPin>()
  if (!siteIds.length) return result
  const CAP = 20000
  const rows = await fetchAllPages<{ session_id: string; message: string; created_at: string }>(
    () => supabase.from('chat_logs').select('session_id, message, created_at')
      .in('site_id', siteIds).eq('role', CRM_MISSED_ROLE)
      .order('created_at', { ascending: true }).order('id', { ascending: true }),
    CAP,
  )
  warnIfCapped('missed pins', rows.length, CAP)
  const latest = new Map<string, MissedPin>()
  for (const r of rows) {
    const p = parseMissedPin(r.message)
    if (p) latest.set(r.session_id, p)
  }
  const on = [...latest].filter(([, p]) => p.on)
  if (!on.length) return result
  const sent = await outboundAts(on.map(([s]) => s))
  // Pins written together (same at + by) are one pin across both records.
  const groupKey = (p: MissedPin) => `${p.at}|${p.by}`
  const groupSent = new Map<string, string[]>()
  for (const [s, p] of on) {
    const k = groupKey(p)
    groupSent.set(k, [...(groupSent.get(k) ?? []), ...(sent.get(s) ?? [])])
  }
  for (const [s, p] of on) if (pinStillOpen(p, groupSent.get(groupKey(p)) ?? [])) result.set(s, p)
  return result
}

/** A lead row's open pin: its own record, or for a chat lead its quote-<id> card. */
export function missedForLead(lead: { id: string; session_id?: string | null }, pins: Map<string, MissedPin>): MissedPin | null {
  const own = lead.session_id ? pins.get(lead.session_id) : undefined
  const viaQuote = lead.id && !lead.id.startsWith('cap-') ? pins.get(quoteSessionId(lead.id)) : undefined
  return own ?? viaQuote ?? null
}

/** One lead's open pin (the record page banner). */
export async function readMissedPin(sessionId: string, siteId: string): Promise<MissedPin | null> {
  const sib = await siblingSession(sessionId).catch(() => null)
  const ids = sib ? [sessionId, sib] : [sessionId]
  const { data } = await supabase.from('chat_logs').select('session_id, message, created_at')
    .in('session_id', ids).eq('site_id', siteId).eq('role', CRM_MISSED_ROLE)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1)
  const p = parseMissedPin(data?.[0]?.message)
  if (!p || !p.on) return null
  const sent = await outboundAts(ids)
  return pinStillOpen(p, ids.flatMap((s) => sent.get(s) ?? [])) ? p : null
}
