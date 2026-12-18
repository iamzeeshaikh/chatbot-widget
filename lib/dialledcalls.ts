// The Dialled calls list (packaging /calls?tab=dialled): every call a member
// placed in the last 60 days, newest first, with who dialled, the lead, the
// outcome, how long it ran and the recording. The pure fold and the "who sees
// what" rule are in lib/dialledcallcore.ts; this file only reads.
//
// Scope, in the same order as the Missed calls list (lib/missedcalls.ts):
//   1. packaging + ZeeDesk only (missedCallsApply) — sports has 'calls' too and
//      must see nothing new;
//   2. the member's OWN sites (memberSites) — a workspace never sees another's
//      calls, and a member limited to some sites sees only those;
//   3. a standard member sees only the calls THEY dialled; an admin sees all;
//   4. contacts masked for a member who may not see them, and — for a member's
//      own call to a lead since handed to somebody else — the lead's name and
//      number withheld (the lead guard would refuse that record anyway).
//
// Load: ONE windowed, role-filtered, capped read of the workspace's crm_call
// rows that name a person or carry a recording, plus per-lead reads for just
// the leads those calls went to. The whole workspace-wide result is shared for
// a few seconds across every open tab on this instance (lib/sharedcache.ts) and
// narrowed per member AFTER, on copies: the list is read during work hours on
// a shared database.

import { supabase, fetchAllPagesSerial, warnIfCapped } from './supabase'
import { memberSites, type Member } from './auth'
import { CRM_CALL_ROLE, CRM_FIELD_ROLE, parseCrmField } from './crm'
import { CONTACT_ROLE, parseContact, asUtcIso } from './visitor'
import { LEAD_CAPTURE_ROLE, parseLeadCapture } from './leadtracking'
import { currentStateForIds } from './leadstate'
import { canSeeAllLeads, visibleToMember } from './teamlead'
import { isOwnLeadsOnly, ownedSessions } from './ownleads'
import { canSeeContacts, scrubText, maskPhone } from './pii'
import { defaultOwnerForSite, workspaceSites, type Workspace } from './workspaces'
import { SITE_DOMAINS } from './sitedomains'
import { storedMemberNames } from './membername'
import { agentDisplayName } from './agentname'
import { shared } from './sharedcache'
import { MISSED_WINDOW_DAYS, missedCallsApply } from './missedcallcore'
import {
  foldDialled, scopeDialled, dialledOutcome, DIALLED_OUTCOME_LABEL,
  type DialledCall, type DialledOutcome, type DialledRaw,
} from './dialledcallcore'

const CALL_ROW_CAP = 10000
const LEAD_ROW_CAP = 5000
/** Seconds of staleness traded for one database read per instance instead of
 *  one per open tab; a call placed a moment ago shows on the next refresh. */
const SHARED_TTL_MS = 20_000

export interface DialledCallRow {
  key: string
  sid: string
  leadId: string
  at: string
  by: string
  byName: string
  outcome: DialledOutcome
  outcomeLabel: string
  duration: number
  recordingSid: string | null
  logged: boolean
  via: DialledCall['via']
  name: string
  phone: string
  phoneHidden: boolean
  /** The lead is no longer this member's to open (reassigned since the call). */
  leadHidden: boolean
  siteId: string
  siteName: string
  domain: string
}

export interface DialledCallsResult {
  rows: DialledCallRow[]
  /** Admins only: every member who dialled in the window, for the filter. */
  agents: { email: string; name: string }[]
  sites: { siteId: string; name: string; domain: string }[]
  capped: boolean
  windowDays: number
}

type LeadInfo = { name: string; phone: string; siteId: string }
interface WorkspaceDialled {
  calls: DialledCall[]
  leads: Map<string, LeadInfo>
  siteNames: Map<string, string>
  capped: boolean
}

const chunks = <T,>(a: T[], n: number): T[][] => { const out: T[][] = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out }

/** The workspace-wide read, the same for every member who asks — so it can be
 *  shared. Nothing here is masked or narrowed; loadDialledCalls does that. */
async function readWorkspaceDialled(ws: Workspace): Promise<WorkspaceDialled> {
  const sites = workspaceSites(ws)
  const since = new Date(Date.now() - MISSED_WINDOW_DAYS * 86_400_000)
  type Row = DialledRaw & { role?: string }
  // The message filter only narrows (rows naming a person, or carrying a
  // recording); foldDialled decides. Inbound rows have by '' and no '@', so
  // most of them never leave the database. Newest first, so a cap ever reached
  // drops the OLDEST and says so.
  const callRows = sites.length ? await fetchAllPagesSerial<Row>(() => supabase.from('chat_logs')
    .select('session_id, site_id, message, created_at')
    .in('site_id', sites).eq('role', CRM_CALL_ROLE).gte('created_at', since.toISOString())
    .or('message.like.*@*,message.like.*recordingSid*')
    .order('created_at', { ascending: false }).order('id', { ascending: false }), CALL_ROW_CAP) : []
  const capped = warnIfCapped('dialled calls', callRows.length, CALL_ROW_CAP)
  const calls = foldDialled(callRows, since.getTime())

  const sessions = [...new Set(calls.map((c) => c.leadId))]
  const quoteIds = sessions.filter((s) => s.startsWith('quote-')).map((s) => s.slice(6))
  type LeadRow = { id: string; site_id: string; name: string | null; phone: string | null }
  const [leadRows, infoRows, siteRows] = await Promise.all([
    (async () => {
      const out: LeadRow[] = []
      for (const c of chunks(quoteIds, 100)) {
        const { data } = await supabase.from('leads').select('id, site_id, name, phone').in('id', c)
        out.push(...((data ?? []) as LeadRow[]))
      }
      return out
    })(),
    (async () => {
      // Name and number corrections, the chat's contact card and the lead
      // capture: the same sources, in the same precedence, as leadPhone.
      const out: { session_id: string; role: string; message: string }[] = []
      for (const c of chunks(sessions, 100)) {
        const got = await fetchAllPagesSerial<{ session_id: string; role: string; message: string }>(() => supabase.from('chat_logs')
          .select('session_id, role, message')
          .in('session_id', c).in('role', [CRM_FIELD_ROLE, CONTACT_ROLE, LEAD_CAPTURE_ROLE])
          .order('created_at', { ascending: true }).order('id', { ascending: true }), LEAD_ROW_CAP)
        warnIfCapped('dialled calls lead rows', got.length, LEAD_ROW_CAP)
        out.push(...got)
      }
      return out
    })(),
    sites.length ? supabase.from('sites').select('site_id, name').in('site_id', sites) : Promise.resolve({ data: [] as { site_id: string; name: string | null }[] }),
  ])

  const src = new Map<string, { field: { name?: string; phone?: string }; contact: { name: string; phone: string }; capture: { name: string; phone: string } }>()
  const of = (id: string) => {
    let v = src.get(id)
    if (!v) { v = { field: {}, contact: { name: '', phone: '' }, capture: { name: '', phone: '' } }; src.set(id, v) }
    return v
  }
  for (const r of infoRows) {
    const v = of(r.session_id)
    if (r.role === CRM_FIELD_ROLE) {
      const f = parseCrmField(r.message)
      // '' clears on purpose, exactly as the record reads it.
      if (f && (f.field === 'name' || f.field === 'phone')) v.field[f.field] = String(f.value ?? '').trim()
    } else if (r.role === CONTACT_ROLE) {
      const c = parseContact(r.message)
      if (c.name) v.contact.name = c.name
      if (c.phone) v.contact.phone = c.phone
    } else {
      const c = parseLeadCapture(r.message)
      if (c?.name) v.capture.name = c.name
      if (c?.phone) v.capture.phone = c.phone
    }
  }
  const leadOf = new Map(leadRows.map((l) => [`quote-${l.id}`, l]))
  const leads = new Map<string, LeadInfo>()
  for (const id of sessions) {
    const v = src.get(id)
    const l = leadOf.get(id)
    const pick = (k: 'name' | 'phone') => (v?.field[k] !== undefined ? v.field[k]! : (v?.contact[k] || v?.capture[k] || String(l?.[k] ?? '')))
    leads.set(id, { name: pick('name').trim(), phone: pick('phone').trim(), siteId: l?.site_id ?? '' })
  }
  const siteNames = new Map((siteRows.data ?? []).map((s) => [String(s.site_id), String(s.name ?? s.site_id)]))
  return { calls, leads, siteNames, capped }
}

export async function loadDialledCalls(member: Member, opts: { agent?: string | null } = {}): Promise<DialledCallsResult> {
  const empty: DialledCallsResult = { rows: [], agents: [], sites: [], capped: false, windowDays: MISSED_WINDOW_DAYS }
  // Packaging + ZeeDesk only; the route refuses first, this is the second line.
  if (!missedCallsApply(member.workspace)) return empty
  const sites = memberSites(member)
  if (!sites.length) return empty
  const allowed = new Set(sites)
  const isAdmin = member.role === 'admin'

  const ws = await shared(`dialled-calls:${member.workspace}`, SHARED_TTL_MS, () => readWorkspaceDialled(member.workspace))
  // The lead's own site first (as the Missed list does), else the call row's.
  const siteOf = (c: DialledCall) => ws.leads.get(c.leadId)?.siteId || c.siteId
  const inSites = ws.calls.filter((c) => allowed.has(siteOf(c)))
  const scoped = scopeDialled(inSites, { email: member.email, isAdmin }, opts.agent)

  const memberNames = await storedMemberNames()
  const personOf = (e: string) => (e ? memberNames.get(e.toLowerCase()) || agentDisplayName(e) : '')

  // A member's own call to a lead that has since gone to somebody else: the
  // call stays listed (it is theirs), but the lead's name and number follow
  // the lead guard. Admins see everything, so this costs them no reads.
  let hiddenLead = (_id: string, _siteId: string) => false
  if (!isAdmin && scoped.length) {
    const ids = [...new Set(scoped.map((c) => c.leadId))]
    const [state, seesAll] = await Promise.all([currentStateForIds(ids), canSeeAllLeads(member)])
    const ownOnly = isOwnLeadsOnly(member)
    const ownedSet = ownOnly ? await ownedSessions(member) : null
    hiddenLead = (id, siteId) => {
      const owner = state.get(id)?.owner ?? defaultOwnerForSite(siteId)
      if (!visibleToMember(owner, member.email, seesAll, ownOnly)) return true
      return !!ownedSet && !ownedSet.has(id)
    }
  }

  const hide = !canSeeContacts(member)
  const now = Date.now()
  const rows: DialledCallRow[] = scoped.map((c) => {
    const lead = ws.leads.get(c.leadId)
    const siteId = siteOf(c)
    const leadHidden = hiddenLead(c.leadId, siteId)
    const rawName = leadHidden ? '' : lead?.name ?? ''
    const rawPhone = leadHidden ? '' : lead?.phone ?? ''
    const outcome = dialledOutcome(c, now)
    return {
      key: c.key, sid: c.sid, leadId: c.leadId, at: asUtcIso(c.at) ?? c.at,
      by: c.by, byName: personOf(c.by),
      outcome, outcomeLabel: DIALLED_OUTCOME_LABEL[outcome],
      duration: c.duration, recordingSid: leadHidden ? null : c.recordingSid,
      logged: c.logged, via: c.via,
      name: hide ? (scrubText(rawName) ?? '') : rawName,
      phone: hide ? (maskPhone(rawPhone) ?? '') : rawPhone,
      phoneHidden: hide && !!rawPhone,
      leadHidden,
      siteId, siteName: ws.siteNames.get(siteId) ?? siteId, domain: SITE_DOMAINS[siteId] ?? '',
    }
  })

  // The agent filter's choices: everyone who dialled on the member's sites —
  // computed from the unfiltered list so picking one agent keeps the others.
  const agents = isAdmin
    ? [...new Set(inSites.map((c) => c.by))].map((email) => ({ email, name: personOf(email) })).sort((a, b) => a.name.localeCompare(b.name))
    : []
  const siteList = sites.map((s) => ({ siteId: s, name: ws.siteNames.get(s) ?? s, domain: SITE_DOMAINS[s] ?? s }))
    .sort((a, b) => a.domain.localeCompare(b.domain))
  return { rows, agents, sites: siteList, capped: ws.capped, windowDays: MISSED_WINDOW_DAYS }
}
