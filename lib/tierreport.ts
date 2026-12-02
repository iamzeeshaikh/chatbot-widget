// Month-end "Lead quality" report (lib/leadtier.ts): of the leads that arrived
// in a Karachi month, how many each tier got, per agent and per site, and what
// became of them. Owner, 2026-12-01: "you had 300 Tier 1 leads — why so few
// sales?". Packaging only, admins only (the Reports page's rule).
//
// The base is the leads that ARRIVED in the month: every `leads` row created
// then, plus chat-captured leads (lead_capture) that never produced a `leads`
// row for the same site + email — the same population the leads list shows.
// Left out: anything marked "not a lead", and leads whose stage is Duplicate or
// Manufacturer (the same customer twice, or a supplier selling to us).

import { supabase, fetchAllPages, warnIfCapped, type PageQuery } from './supabase'
import { LEAD_STATUS_ROLE } from './leadstatus'
import { foldStageRows } from './leadstate'
import { CRM_STAGE_ROLE, isCrmStage, type CrmStage } from './crm'
import { LEAD_CAPTURE_ROLE, parseLeadCapture } from './leadtracking'
import { ASSIGNMENT_ROLE } from './assignment'
import { notALeadSessions } from './notalead'
import { tierBySession } from './leadtier'
import { defaultOwnerForSite } from './workspaces'
import { pktMonthRange, type ReportRange } from './datetime'
import { quoteSessionId } from './quoteintake'
import type { LeadTier } from './leadtiercore'

export type TierKey = 't1' | 't2' | 't3' | 'unmarked'
export type Outcome = 'quoted' | 'won' | 'lost' | 'open'
export const TIER_KEYS: TierKey[] = ['t1', 't2', 't3', 'unmarked']

export interface TierCell { leads: number; quoted: number; won: number; lost: number; open: number }
export interface TierRow { key: string; label: string; total: number; tiers: Record<TierKey, TierCell> }

export interface TierReport {
  month: string            // YYYY-MM (Karachi)
  range: ReportRange
  totals: Record<TierKey, TierCell> & { all: number }
  agents: TierRow[]
  sites: TierRow[]
  excluded: { notALead: number; duplicate: number; manufacturer: number }
  capped: boolean
}

const QUOTED: CrmStage[] = ['quote_sent', 'follow_up', 'pending_design', 'on_hold']
const LOST: CrmStage[] = ['lost', 'not_interested', 'no_response', 'contact_not_successful']

export function outcomeOf(stage: CrmStage): Outcome {
  if (stage === 'won') return 'won'
  if (QUOTED.includes(stage)) return 'quoted'
  if (LOST.includes(stage)) return 'lost'
  return 'open'
}

const emptyCell = (): TierCell => ({ leads: 0, quoted: 0, won: 0, lost: 0, open: 0 })
const emptyTiers = (): Record<TierKey, TierCell> => ({ t1: emptyCell(), t2: emptyCell(), t3: emptyCell(), unmarked: emptyCell() })
const tierKey = (t: LeadTier | null | undefined): TierKey => (t === 1 ? 't1' : t === 2 ? 't2' : t === 3 ? 't3' : 'unmarked')
const naive = (s: string) => (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`)

/** One lead in the base, with every session id it may carry marks on. */
export interface BaseLead { site: string; email: string; createdAt: string; sessions: string[] }

export async function buildTierReport(sites: string[], year: number, month: number, siteNames: Record<string, string> = {}): Promise<TierReport> {
  const range = pktMonthRange(year, month)
  const monthKey = `${year}-${String(month).padStart(2, '0')}`
  const CAP = 20000
  let capped = false

  const [leadRows, captureRows, allLeadKeys] = await Promise.all([
    fetchAllPages<{ id: string; site_id: string; email: string | null; created_at: string }>(
      () => supabase.from('leads').select('id, site_id, email, created_at')
        .in('site_id', sites).gte('created_at', range.from).lt('created_at', range.to)
        .order('created_at', { ascending: true }).order('id', { ascending: true }), CAP),
    fetchAllPages<{ session_id: string; site_id: string; message: string; created_at: string }>(
      () => supabase.from('chat_logs').select('session_id, site_id, message, created_at')
        .in('site_id', sites).eq('role', LEAD_CAPTURE_ROLE).gte('created_at', range.from).lt('created_at', range.to)
        .order('created_at', { ascending: true }).order('id', { ascending: true }), CAP),
    // Every leads row's site+email (any month), to tell a capture that has a
    // leads row from one that does not. Two narrow columns.
    fetchAllPages<{ site_id: string; email: string | null }>(
      () => supabase.from('leads').select('site_id, email').in('site_id', sites)
        .gte('created_at', '2026-06-01T00:00:00Z').order('created_at', { ascending: true }).order('id', { ascending: true }), 60000),
  ])
  capped = warnIfCapped('tierreport leads', leadRows.length, CAP) || capped
  capped = warnIfCapped('tierreport captures', captureRows.length, CAP) || capped
  capped = warnIfCapped('tierreport lead keys', allLeadKeys.length, 60000) || capped

  // Chat session per site+email (newest capture), for linking a leads row to
  // its chat record — the same matching the leads list does.
  const chatByKey = new Map<string, string>()
  for (const r of captureRows) {
    const e = (parseLeadCapture(r.message)?.email ?? '').trim().toLowerCase()
    if (e) chatByKey.set(`${r.site_id}|${e}`, r.session_id)
  }
  const leadKeys = new Set(allLeadKeys.map((l) => `${l.site_id}|${(l.email ?? '').trim().toLowerCase()}`))

  const base: BaseLead[] = []
  for (const l of leadRows) {
    const email = (l.email ?? '').trim().toLowerCase()
    const chat = email ? chatByKey.get(`${l.site_id}|${email}`) : undefined
    base.push({ site: l.site_id, email, createdAt: naive(l.created_at), sessions: chat ? [quoteSessionId(l.id), chat] : [quoteSessionId(l.id)] })
  }
  const seenCapture = new Set<string>()
  for (const r of captureRows) {
    const email = (parseLeadCapture(r.message)?.email ?? '').trim().toLowerCase()
    if (email && leadKeys.has(`${r.site_id}|${email}`)) continue      // has a leads row: counted there
    if (seenCapture.has(r.session_id)) continue
    seenCapture.add(r.session_id)
    base.push({ site: r.site_id, email, createdAt: naive(r.created_at), sessions: [r.session_id] })
  }

  // State: not-a-lead, stage, owner, tier — all role-filtered reads.
  const allSessions = Array.from(new Set(base.flatMap((b) => b.sessions)))
  const [notLeads, { marks, capped: tierCapped }, stageRows, ownerRows] = await Promise.all([
    notALeadSessions(sites),
    tierBySession(sites),
    // crm_stage AND the legacy lead_status, folded like the pipeline
    // (lib/leadstate.ts foldStageRows): a pre-CRM lead is not "open".
    chunked<{ session_id: string; role: string; message: string; created_at: string }>(allSessions, (ids) => supabase.from('chat_logs').select('session_id, role, message, created_at')
      .in('session_id', ids).in('role', [CRM_STAGE_ROLE, LEAD_STATUS_ROLE]).order('created_at', { ascending: true }).order('id', { ascending: true })),
    chunked(allSessions, (ids) => supabase.from('chat_logs').select('session_id, message, created_at')
      .in('session_id', ids).eq('role', ASSIGNMENT_ROLE).order('created_at', { ascending: true })),
  ])
  capped = capped || tierCapped

  const stageOf = foldStageRows(stageRows)
  const ownerOf = new Map<string, { email: string | null; at: string }>()
  for (const r of ownerRows) ownerOf.set(r.session_id, { email: (r.message ?? '').trim() || null, at: String(r.created_at) })

  const totals = emptyTiers()
  const agents = new Map<string, TierRow>()
  const siteRows = new Map<string, TierRow>()
  const excluded = { notALead: 0, duplicate: 0, manufacturer: 0 }

  for (const b of base) {
    if (b.sessions.some((s) => notLeads.has(s))) { excluded.notALead++; continue }
    const newest = <T extends { at: string }>(m: Map<string, T>) => b.sessions.map((s) => m.get(s)).filter((x): x is T => !!x).sort((x, y) => (x.at < y.at ? 1 : -1))[0]
    const stage = newest(stageOf)?.stage ?? 'new'
    if (stage === 'duplicate') { excluded.duplicate++; continue }
    if (stage === 'manufacturer') { excluded.manufacturer++; continue }
    const tier = newest(new Map(b.sessions.filter((s) => marks.has(s)).map((s) => [s, marks.get(s)!])))?.tier ?? null
    const owner = newest(ownerOf)
    const ownerEmail = owner ? owner.email : defaultOwnerForSite(b.site)
    const k = tierKey(tier), o = outcomeOf(stage)

    const add = (cell: TierCell) => { cell.leads++; cell[o]++ }
    add(totals[k])
    const ak = ownerEmail ?? '__unassigned__'
    const ar = agents.get(ak) ?? { key: ak, label: ownerEmail ? ownerEmail.split('@')[0] : 'Unassigned', total: 0, tiers: emptyTiers() }
    ar.total++; add(ar.tiers[k]); agents.set(ak, ar)
    const sr = siteRows.get(b.site) ?? { key: b.site, label: siteNames[b.site] ?? b.site, total: 0, tiers: emptyTiers() }
    sr.total++; add(sr.tiers[k]); siteRows.set(b.site, sr)
  }

  const all = TIER_KEYS.reduce((n, k) => n + totals[k].leads, 0)
  return {
    month: monthKey, range, totals: { ...totals, all },
    agents: [...agents.values()].sort((a, b) => b.total - a.total),
    sites: [...siteRows.values()].sort((a, b) => b.total - a.total),
    excluded, capped,
  }
}

// `.in()` with thousands of ids would overflow the URL; read in slices.
// Paged per slice: 100 busy leads carry far more than the 1,000 rows one
// response returns, and oldest-first the rows left out would be the newest
// (the current stage and owner). CLAUDE.md §6.
async function chunked<T>(ids: string[], make: (ids: string[]) => PageQuery<T>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const rows = await fetchAllPages<T>(() => make(ids.slice(i, i + 100)), 100000)
    warnIfCapped('tier report rows', rows.length, 100000)
    out.push(...rows)
  }
  return out
}
