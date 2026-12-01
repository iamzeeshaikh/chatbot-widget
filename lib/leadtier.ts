// Lead quality tiers — the sales person's own verdict on a lead (owner,
// 2026-12-01). Packaging only (feature 'leadtier').
//
// Tier 1 is a top-quality lead, Tier 2 second tier, Tier 3 third tier. The
// judgement is the agent's: nothing here defines what makes a lead Tier 1 and
// nothing assigns a tier automatically. No behaviour hangs on it yet either —
// the owner plans to give Tier 2 leads to a junior agent and let the bot work
// Tier 3 later. Today it is a label plus a month-end report ("you had 300
// Tier 1 leads, why so few sales?").
//
// Storage: a `crm_tier` control row on the lead's session, JSON
// { tier: 1|2|3|null, by, at, note? }. Append-only, newest wins, null = cleared.
// A chat lead is two records (the chat session and the `quote-<leadId>` card
// the quote bot works). The writer puts the mark on both (matched by site +
// email, see siblingSession); readers that hold both ids take the newer.

import { supabase, fetchAllPages, warnIfCapped } from './supabase'
import { writeControlRow } from './leadrecord'
import { CRM_TIER_ROLE, CRM_NOTE_ROLE, type CrmNoteEntry } from './crm'
import { isQuoteSessionId, quoteSessionId } from './quoteintake'
import { LEAD_CAPTURE_ROLE, parseLeadCapture } from './leadtracking'
import { CONTACT_ROLE, parseContact } from './visitor'
import { parseLeadTier, LEAD_TIER_HINT, LEAD_TIER_LABEL, MAX_TIER_NOTE, type LeadTier, type LeadTierMark } from './leadtiercore'

export * from './leadtiercore'

/**
 * The other record of a chat lead: chat session <-> quote-<leadId>.
 *
 * The `leads` table has no session column, so the two are matched the way the
 * leads list matches them: same site, same email (the chat side's email from
 * its lead_capture row, else its contact row). Best effort; null when there is
 * no email or no match.
 */
export async function siblingSession(id: string): Promise<string | null> {
  if (isQuoteSessionId(id)) {
    const { data: lead } = await supabase.from('leads').select('site_id, email').eq('id', id.slice('quote-'.length)).maybeSingle()
    const email = String(lead?.email ?? '').trim().toLowerCase()
    if (!lead?.site_id || !email) return null
    const { data } = await supabase.from('chat_logs').select('session_id, message')
      .eq('site_id', lead.site_id).eq('role', LEAD_CAPTURE_ROLE).ilike('message', `%${email}%`)
      .order('created_at', { ascending: false }).limit(5)
    const hit = (data ?? []).find((r) => (parseLeadCapture(r.message)?.email ?? '').toLowerCase() === email)
    return hit?.session_id ?? null
  }
  const { data: rows } = await supabase.from('chat_logs').select('site_id, role, message')
    .eq('session_id', id).in('role', [LEAD_CAPTURE_ROLE, CONTACT_ROLE])
    .order('created_at', { ascending: false }).limit(10)
  let email = '', siteId = ''
  for (const r of rows ?? []) {
    siteId = siteId || r.site_id
    const e = r.role === LEAD_CAPTURE_ROLE ? parseLeadCapture(r.message)?.email : parseContact(r.message).email
    if (e && !email) email = e.trim().toLowerCase()
  }
  if (!email || !siteId) return null
  const { data } = await supabase.from('leads').select('id').eq('site_id', siteId).ilike('email', email)
    .order('created_at', { ascending: false }).limit(1)
  return data?.[0]?.id ? quoteSessionId(String(data[0].id)) : null
}

/** The current tier of one lead (either of its records; newest wins). */
export async function readLeadTier(id: string): Promise<LeadTierMark | null> {
  const sib = await siblingSession(id).catch(() => null)
  const ids = sib ? [id, sib] : [id]
  const { data } = await supabase.from('chat_logs').select('message, created_at')
    .in('session_id', ids).eq('role', CRM_TIER_ROLE)
    .order('created_at', { ascending: false }).limit(1)
  const m = parseLeadTier(data?.[0]?.message)
  return m && m.tier ? m : null
}

/** The one writer: the crm_tier row + a CRM note so the timeline shows it. */
export async function writeLeadTier(opts: {
  leadId: string; siteId: string; tier: LeadTier | null; by: string; note?: string
}): Promise<{ error: string | null; mark: LeadTierMark }> {
  const at = new Date().toISOString()
  const note = (opts.note ?? '').trim().slice(0, MAX_TIER_NOTE)
  const mark: LeadTierMark = { tier: opts.tier, by: opts.by, at, ...(note ? { note } : {}) }
  const { error } = await writeControlRow({
    sessionId: opts.leadId, siteId: opts.siteId, role: CRM_TIER_ROLE, at, message: JSON.stringify(mark),
  })
  if (error) return { error, mark }
  // A chat lead's other record gets the same mark, so every list that reads
  // either id agrees (same idea as a stage change writing to all merged ids).
  const sib = await siblingSession(opts.leadId).catch(() => null)
  if (sib) await writeControlRow({ sessionId: sib, siteId: opts.siteId, role: CRM_TIER_ROLE, at, message: JSON.stringify(mark) })
  const n: CrmNoteEntry = {
    id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    body: opts.tier
      ? `Lead quality: ${LEAD_TIER_LABEL[opts.tier]} (${LEAD_TIER_HINT[opts.tier].toLowerCase()})${note ? ` — ${note}` : ''}`
      : 'Lead quality mark cleared',
    author: opts.by, at,
  }
  await writeControlRow({ sessionId: opts.leadId, siteId: opts.siteId, role: CRM_NOTE_ROLE, at, message: JSON.stringify(n) })
  return { error: null, mark }
}

/**
 * The current tier of every marked session on these sites. Role-filtered and
 * capped (CLAUDE.md §6); the newest row per session wins and a null clears.
 * Returns marks keyed by the session id they were written on — callers that
 * deal in leads resolve a lead's two ids with `tierForLead`.
 */
export async function tierBySession(siteIds: string[]): Promise<{ marks: Map<string, LeadTierMark & { tier: LeadTier }>; capped: boolean }> {
  const marks = new Map<string, LeadTierMark & { tier: LeadTier }>()
  if (!siteIds.length) return { marks, capped: false }
  const CAP = 50000
  const rows = await fetchAllPages<{ session_id: string; message: string; created_at: string }>(
    () => supabase.from('chat_logs').select('session_id, message, created_at')
      .in('site_id', siteIds).eq('role', CRM_TIER_ROLE)
      .order('created_at', { ascending: true }).order('id', { ascending: true }),
    CAP,
  )
  const capped = warnIfCapped('leadtier', rows.length, CAP)
  for (const r of rows) {
    const m = parseLeadTier(r.message)
    if (!m) continue
    if (m.tier) marks.set(r.session_id, { ...m, tier: m.tier, at: m.at || String(r.created_at) })
    else marks.delete(r.session_id)
  }
  return { marks, capped }
}
