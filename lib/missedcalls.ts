// The Missed calls list (packaging /calls, ZeeDesk #calls): every inbound call
// nobody answered in the last 60 days, one row per call, with what we know
// about the caller and whether anybody called back. Ported from WizPack
// (lib/missedcalls.ts, 10 Dec 2026), adapted to ZeeOps: no lead-class routing
// gate or number groups here, and the dialled line is the one stored on the
// call row (missed calls filed from 18 Dec 2026 on).
//
// A missed call is a crm_call row with status 'inbound_missed' or 'voicemail'
// (lib/missedcallcore.ts); rows fold by CallSid exactly as the record does.
//
// Read-only. Scope: the member's OWN workspace sites (memberSites), then the
// leads' access rule (owner / unassigned pool / team lead / own-leads-only, as
// guardLeadAccess), contacts masked for a member who may not see them. A lead
// marked "not a lead" is kept, flagged, for its own filter.
//
// Bounded: roles filtered in the query, a created_at window, paged with
// fetchAllPagesSerial + warnIfCapped, per-lead reads only for missed leads.

import { supabase, fetchAllPagesSerial, warnIfCapped } from './supabase'
import { memberSites, type Member } from './auth'
import { CRM_CALL_ROLE, CRM_WA_OUT_ROLE, CRM_NOTE_ROLE, CRM_FIELD_ROLE, CRM_NOT_A_LEAD_ROLE, CRM_STAGE_LABEL, parseCrmField, type CrmStage } from './crm'
import { CRM_EMAIL_ROLE } from './crmemail'
import { parseCall, type CallEntry } from './call'
import { parseNotALead } from './notalead'
import { currentStateForIds } from './leadstate'
import { canSeeAllLeads, visibleToMember } from './teamlead'
import { isOwnLeadsOnly, ownedSessions } from './ownleads'
import { canSeeContacts, scrubText, maskPhone, maskEmail } from './pii'
import { isCallLeadMessage, stripQuoteTag } from './quoteintake'
import { orderDetails } from './lostreasons'
import { defaultOwnerForSite, hasFeature } from './workspaces'
import { SITE_DOMAINS } from './sitedomains'
import { phoneKey } from './identity'
import { asUtcIso } from './visitor'
import { isBotWaRow } from './whatsapp'
import { storedMemberNames } from './membername'
import { agentDisplayName } from './agentname'
import {
  MISSED_WINDOW_DAYS, CALLBACK_OUTCOME, foldCall, isInboundCall, isMissedCall, missedCallsApply, missedOnLead,
} from './missedcallcore'

const MISSED_ROW_CAP = 10000
const LEAD_ROW_CAP = 20000

export interface MissedCallRow {
  /** The CallSid: one row per call. */
  sid: string
  leadId: string
  at: string
  /** 'missed' = rang out, no message; 'voicemail' = a message was left. */
  kind: 'missed' | 'voicemail'
  duration: number
  /** Played through /api/leads/<leadId>/call/recording?sid=… */
  recordingSid: string | null
  phone: string
  phoneHidden: boolean
  name: string
  email: string
  siteId: string
  siteName: string
  domain: string
  siteStatus: 'confirmed' | 'guess' | 'unknown'
  siteNote: string
  /** Our number that was dialled (stored on the call row), or null. */
  line: string | null
  /** This call opened the lead. */
  newCaller: boolean
  /** The lead was opened by an EARLIER call from this caller. */
  repeatCaller: boolean
  leadCreatedAt: string | null
  product: string
  quantity: string
  enquiry: string
  owner: string | null
  ownerName: string
  stage: string
  stageLabel: string
  /** Inbound calls (missed, voicemail or answered) from this number in the window. */
  callsFromNumber: number
  missedFromNumber: number
  callback: { by: string; byName: string; at: string; outcome: string; logged: boolean } | null
  otherReplies: { channel: 'email' | 'whatsapp'; by: string; byName: string; at: string }[]
  notALead: boolean
}

export interface MissedCallsResult {
  rows: MissedCallRow[]
  sites: { siteId: string; name: string; domain: string }[]
  capped: boolean
  windowDays: number
}

type Row = { session_id: string; site_id: string; role: string; message: string; created_at: string }
const chunks = <T,>(a: T[], n: number): T[][] => { const out: T[][] = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out }
const ms = (s: string | null | undefined) => Date.parse(asUtcIso(s ?? '') ?? '') || 0

function calledOf(message: string): string {
  try { const o = JSON.parse(message); return typeof o?.to === 'string' ? o.to : '' } catch { return '' }
}

function siteCaveat(message: string): { status: 'confirmed' | 'guess' | 'unknown'; note: string } {
  const m = String(message ?? '')
  const guess = m.match(/Site is a BEST GUESS[^\n]*/)
  if (guess) return { status: 'guess', note: guess[0].trim() }
  const unknown = m.match(/Site not identified[^\n]*/)
  if (unknown) return { status: 'unknown', note: unknown[0].trim() }
  return { status: 'confirmed', note: '' }
}

/** A short excerpt of what the customer asked for, never the call boilerplate. */
function enquiryOf(message: string): string {
  if (isCallLeadMessage(message)) return ''
  let t = stripQuoteTag(message)
  const userLines = t.split('\n').filter((l) => /^\s*(user|visitor)\s*:/i.test(l)).map((l) => l.replace(/^\s*(user|visitor)\s*:\s*/i, ''))
  if (userLines.length) t = userLines.join(' · ')
  else {
    const msg = t.match(/^\s*(?:Message|Comments?|Details|Requirements?)\s*:\s*([\s\S]+)/im)
    if (msg) t = msg[1]
  }
  t = t.replace(/\n\nSite (?:is a BEST GUESS|not identified)[\s\S]*$/, '').replace(/\s+/g, ' ').trim()
  return t.length > 220 ? `${t.slice(0, 217)}…` : t
}

export async function loadMissedCalls(member: Member): Promise<MissedCallsResult> {
  const empty = (sites: MissedCallsResult['sites'] = []): MissedCallsResult => ({ rows: [], sites, capped: false, windowDays: MISSED_WINDOW_DAYS })
  // Packaging + ZeeDesk only; the route refuses first, this is the second line.
  if (!missedCallsApply(member.workspace) || !hasFeature(member.workspace, 'calls')) return empty()
  const sites = memberSites(member)
  if (!sites.length) return empty()
  const since = new Date(Date.now() - MISSED_WINDOW_DAYS * 86_400_000).toISOString()

  // 1. The missed rows. The message filter only narrows; parseCall decides.
  //    Newest first, so a cap ever reached drops the OLDEST and says so.
  const missedRows = await fetchAllPagesSerial<Row>(() => supabase.from('chat_logs')
    .select('session_id, site_id, role, message, created_at')
    .in('site_id', sites).eq('role', CRM_CALL_ROLE).gte('created_at', since)
    .or('message.like.*inbound_missed*,message.like.*voicemail*')
    .order('created_at', { ascending: false }).order('id', { ascending: false }), MISSED_ROW_CAP)
  const capped = warnIfCapped('missed calls', missedRows.length, MISSED_ROW_CAP)
  const sessions = [...new Set(missedRows.filter((r) => { const c = parseCall(r.message); return !!c && isMissedCall(c) }).map((r) => r.session_id))]

  const siteRowsP = supabase.from('sites').select('site_id, name').in('site_id', sites)
  if (!sessions.length) {
    const { data } = await siteRowsP
    return { ...empty(siteList(data ?? [], sites)), capped }
  }

  // 2. For just those leads: every call row (callbacks, voicemail recordings),
  //    replies by email / WhatsApp, "Site changed" notes, contact corrections
  //    and not-a-lead marks.
  const quoteIds = sessions.filter((s) => s.startsWith('quote-')).map((s) => s.slice(6))
  type LeadRow = { id: string; site_id: string; name: string | null; email: string | null; phone: string | null; message: string | null; created_at: string }
  const [leadRows, sessRows, siteRows, state, seesAll, memberNames] = await Promise.all([
    (async () => {
      const out: LeadRow[] = []
      for (const c of chunks(quoteIds, 100)) {
        const { data } = await supabase.from('leads').select('id, site_id, name, email, phone, message, created_at').in('id', c)
        out.push(...((data ?? []) as LeadRow[]))
      }
      return out
    })(),
    (async () => {
      const out: Row[] = []
      for (const c of chunks(sessions, 100)) {
        const got = await fetchAllPagesSerial<Row>(() => supabase.from('chat_logs')
          .select('session_id, site_id, role, message, created_at')
          .in('session_id', c).in('role', [CRM_CALL_ROLE, CRM_EMAIL_ROLE, CRM_WA_OUT_ROLE, CRM_NOTE_ROLE, CRM_FIELD_ROLE, CRM_NOT_A_LEAD_ROLE])
          .order('created_at', { ascending: true }).order('id', { ascending: true }), LEAD_ROW_CAP)
        warnIfCapped('missed calls lead rows', got.length, LEAD_ROW_CAP)
        out.push(...got)
      }
      return out
    })(),
    siteRowsP,
    currentStateForIds(sessions),
    canSeeAllLeads(member),
    storedMemberNames(),
  ])
  const ownOnly = isOwnLeadsOnly(member)
  const ownedSet = ownOnly ? await ownedSessions(member) : null
  const hide = !canSeeContacts(member)
  const siteName = new Map((siteRows.data ?? []).map((s) => [String(s.site_id), String(s.name ?? s.site_id)]))
  const personOf = (e: string) => (e ? memberNames.get(e.toLowerCase()) || agentDisplayName(e) : '')
  const leadOf = new Map(leadRows.map((l) => [`quote-${l.id}`, l]))
  const allowedSites = new Set(sites)

  const calls = new Map<string, Map<string, CallEntry>>()
  const calledBySid = new Map<string, string>()
  const replies = new Map<string, { channel: 'email' | 'whatsapp'; by: string; at: string }[]>()
  const siteSet = new Set<string>()
  const fields = new Map<string, { email?: string; phone?: string }>()
  const spam = new Map<string, boolean>()
  const siteOfSession = new Map<string, string>()
  for (const r of sessRows) {
    if (!siteOfSession.has(r.session_id)) siteOfSession.set(r.session_id, r.site_id)
    if (r.role === CRM_CALL_ROLE) {
      const c = parseCall(r.message)
      if (!c) continue
      const m = calls.get(r.session_id) ?? new Map<string, CallEntry>()
      m.set(c.sid, foldCall(m.get(c.sid), c))
      calls.set(r.session_id, m)
      const to = calledOf(r.message)
      if (to) calledBySid.set(c.sid, to)
    } else if (r.role === CRM_EMAIL_ROLE || r.role === CRM_WA_OUT_ROLE) {
      if (r.role === CRM_WA_OUT_ROLE && isBotWaRow(r.message)) continue
      let by = '', at = '', bot = false
      try { const o = JSON.parse(r.message); by = String(o?.sentBy ?? o?.by ?? ''); at = String(o?.at ?? ''); bot = o?.bot === true } catch { /* keep blanks */ }
      if (bot) continue
      const a = replies.get(r.session_id) ?? []
      a.push({ channel: r.role === CRM_EMAIL_ROLE ? 'email' : 'whatsapp', by, at: asUtcIso(at || r.created_at) ?? r.created_at })
      replies.set(r.session_id, a)
    } else if (r.role === CRM_NOTE_ROLE) {
      if (/"body":"Site changed from /.test(r.message)) siteSet.add(r.session_id)
    } else if (r.role === CRM_FIELD_ROLE) {
      const f = parseCrmField(r.message)
      if (!f || (f.field !== 'email' && f.field !== 'phone')) continue
      const cur = fields.get(r.session_id) ?? {}
      cur[f.field] = String(f.value ?? '').trim()
      fields.set(r.session_id, cur)
    } else if (r.role === CRM_NOT_A_LEAD_ROLE) {
      const m = parseNotALead(r.message)
      if (m) spam.set(r.session_id, m.spam)
    }
  }

  const ownerOf = (id: string, siteId: string) => state.get(id)?.owner ?? defaultOwnerForSite(siteId)
  const phoneOf = (id: string) => (fields.get(id)?.phone || leadOf.get(id)?.phone || '').trim()

  // How often each number rang us in the window, across leads.
  const sinceMs = Date.parse(since)
  const perNumber = new Map<string, { all: number; missed: number }>()
  for (const [id, m] of calls) {
    const key = phoneKey(phoneOf(id)) || id
    const cur = perNumber.get(key) ?? { all: 0, missed: 0 }
    for (const c of m.values()) {
      if (!isInboundCall(c) || ms(c.at) < sinceMs) continue
      cur.all++
      if (isMissedCall(c)) cur.missed++
    }
    perNumber.set(key, cur)
  }

  const rows: MissedCallRow[] = []
  for (const [id, m] of calls) {
    const lead = leadOf.get(id)
    const siteId = lead?.site_id ?? siteOfSession.get(id) ?? ''
    if (!allowedSites.has(siteId)) continue
    const owner = ownerOf(id, siteId)
    // The lead guard's rule (lib/leadrecord.ts guardLeadAccess), per lead.
    if (!visibleToMember(owner, member.email, seesAll, ownOnly)) continue
    if (ownedSet && !ownedSet.has(id)) continue
    const message = String(lead?.message ?? '')
    const caveat = siteSet.has(id) ? { status: 'confirmed' as const, note: '' } : siteCaveat(message)
    const rawPhone = phoneOf(id)
    const rawEmail = (fields.get(id)?.email || lead?.email || '').trim()
    const own = /^\s*assistant\s*:/im.test(message)
      ? message.split('\n').filter((l) => /^\s*(user|visitor)\s*:/i.test(l)).join('\n')
      : message
    const od = orderDetails(own)
    const rawName = String(lead?.name ?? '').trim()
    const count = perNumber.get(phoneKey(rawPhone) || id) ?? { all: 1, missed: 1 }
    const enquiry = enquiryOf(message)
    const stage = state.get(id)?.stage ?? 'new'
    const callLead = !!lead && isCallLeadMessage(message)
    for (const { call: c, callback: cb, firstInbound } of missedOnLead([...m.values()], sinceMs)) {
      const at = asUtcIso(c.at) ?? c.at
      const after = ms(at)
      rows.push({
        sid: c.sid,
        leadId: id,
        at,
        kind: c.status === 'voicemail' ? 'voicemail' : 'missed',
        duration: c.duration ?? 0,
        recordingSid: c.recordingSid ?? null,
        phone: hide ? (maskPhone(rawPhone) ?? '') : rawPhone,
        phoneHidden: hide && !!rawPhone,
        name: hide ? (scrubText(rawName) ?? '') : rawName,
        email: hide ? (maskEmail(rawEmail) ?? '') : rawEmail,
        siteId,
        siteName: siteName.get(siteId) ?? siteId,
        domain: SITE_DOMAINS[siteId] ?? '',
        siteStatus: caveat.status,
        siteNote: hide ? (scrubText(caveat.note) ?? '') : caveat.note,
        line: calledBySid.get(c.sid)?.replace(/^whatsapp:/, '') || null,
        newCaller: callLead && firstInbound,
        repeatCaller: callLead && !firstInbound,
        leadCreatedAt: lead ? asUtcIso(lead.created_at) ?? lead.created_at : null,
        product: (hide ? scrubText(od.product) : od.product) ?? '',
        quantity: od.quantity,
        enquiry: hide ? (scrubText(enquiry) ?? '') : enquiry,
        owner,
        ownerName: owner ? personOf(owner) : '',
        stage,
        stageLabel: CRM_STAGE_LABEL[stage as CrmStage] ?? String(stage),
        callsFromNumber: count.all,
        missedFromNumber: count.missed,
        callback: cb ? {
          by: cb.by, byName: cb.by ? personOf(cb.by) : 'The team', at: asUtcIso(cb.at) ?? cb.at,
          outcome: CALLBACK_OUTCOME[cb.status] ?? cb.status, logged: cb.manual === true,
        } : null,
        otherReplies: (replies.get(id) ?? []).filter((r) => ms(r.at) > after)
          .map((r) => ({ ...r, byName: r.by ? personOf(r.by) : '' })),
        notALead: spam.get(id) === true,
      })
    }
  }
  rows.sort((a, b) => ms(b.at) - ms(a.at))
  return { rows, sites: siteList(siteRows.data ?? [], sites), capped, windowDays: MISSED_WINDOW_DAYS }
}

function siteList(data: { site_id: unknown; name: unknown }[], sites: string[]): MissedCallsResult['sites'] {
  const name = new Map(data.map((s) => [String(s.site_id), String(s.name ?? s.site_id)]))
  return sites.map((s) => ({ siteId: s, name: name.get(s) ?? s, domain: SITE_DOMAINS[s] ?? s }))
    .sort((a, b) => a.domain.localeCompare(b.domain))
}
