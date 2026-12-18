// Who is ringing, for the incoming-call popup (app/components/Softphone.tsx).
// Packaging and ZeeDesk only (ported from WizPack 99cc7a2 + d9875e4, 18 Dec 2026).
// Sports is untouched: its ring carries no card token and the route refuses it.
//
// The popup used to say only the `leadName` parameter or "New caller". The
// ring now also carries an opaque, encrypted `callCard` token (caller + dialled
// number, 15 minutes, lib/callcard.ts) on each browser leg, and the popup asks
// GET /api/calls/caller for the card as the SIGNED-IN member, so every rule is
// applied server-side for the person looking:
//   • the number is shown in full, except to a member who may not read contacts
//     (lib/pii.ts canSeeContacts), who sees its last 3 digits;
//   • the matched lead's name, site, owner and tier are shown to whoever the
//     call rings; the name is scrubbed for a contact-restricted member;
//   • the "Open lead" link only when the member may open that lead
//     (guardLeadAccess, the record's own rule).
// The customer's number still never travels as a plain Twilio parameter.
//
// Which website: the dialled number decides when it is a per-site number
// (TWILIO_SITE_NUMBERS, siteForCalledNumber); otherwise a tel: tap on one of our
// sites in the last 10 minutes is shown as a GUESS (siteFromRecentTap); otherwise
// the line is shared and the card says so.

import { supabase } from './supabase'
import { type Member } from './auth'
import { canSeeContacts, scrubText } from './pii'
import { phoneKey } from './identity'
import { CRM_FIELD_ROLE, parseCrmField } from './crm'
import { CONTACT_ROLE, parseContact } from './visitor'
import { LEAD_CAPTURE_ROLE, parseLeadCapture } from './leadtracking'
import { quoteSessionId, isCallLeadMessage } from './quoteintake'
import { workspaceSites, defaultOwnerForSite, hasFeature, type Workspace } from './workspaces'
import { SITE_DOMAINS } from './sitedomains'
import { siteForCalledNumber } from './inbound'
import { siteFromRecentTap } from './callintent'
import { formatPhone, maskPhoneTail } from './phoneformat'
import { guardLeadAccess } from './leadrecord'
import { currentStateForIds } from './leadstate'
import { readLeadTier, LEAD_TIER_LABEL } from './leadtier'
import { storedMemberNames } from './membername'
import { agentDisplayName } from './agentname'
import { pickPrimary } from './calleridcore'

export { sealCallCard, openCallCard } from './callcard'
export { pickPrimary }

// ── The dialled line ────────────────────────────────────────────────────────
export interface CallSite { siteId: string; name: string; domain: string }
export interface CallLine {
  number: string
  display: string
  /** The site(s) the call is for. One and `guess: false` = sure. */
  sites: CallSite[]
  /** True when the site comes from a recent tap on a phone link, not the number. */
  guess: boolean
}

async function siteNames(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map()
  const { data } = await supabase.from('sites').select('site_id, name').in('site_id', ids)
  return new Map((data ?? []).map((s) => [String(s.site_id), String(s.name ?? s.site_id)]))
}

export async function lineFor(to: string, workspace: Workspace): Promise<CallLine | null> {
  const number = String(to || '').replace(/^whatsapp:/, '')
  if (!number) return null
  let ids: string[] = []
  let guess = false
  const known = siteForCalledNumber(number, workspace)
  if (known) ids = [known]
  else {
    const tap = await siteFromRecentTap(workspace).catch(() => null)
    if (tap?.sure && tap.siteId) { ids = [tap.siteId]; guess = true }
    else if (tap && tap.candidates.length > 1) { ids = tap.candidates.slice(0, 3); guess = true }
  }
  const names = await siteNames(ids)
  return { number, display: formatPhone(number).display, guess, sites: ids.map((s) => ({ siteId: s, name: names.get(s) ?? s, domain: SITE_DOMAINS[s] ?? s })) }
}

// ── Matching ────────────────────────────────────────────────────────────────
export interface CallerMatch { sessionId: string; siteId: string; name: string; createdAt: string; placeholder: boolean }

const MATCH_CAP = 1000
const MATCH_TTL_MS = 30_000
const matchCache = new Map<string, { at: number; value: Promise<CallerMatch[]> }>()

/** Every lead of this workspace whose CURRENT number is this caller's, newest
 *  first: a correction on the record (an empty one clears it), else the
 *  agent-entered contact row, else what a chat captured, else the leads row.
 *  Cached 30 s per number, because every browser that rings asks at once. */
export async function matchCaller(phone: string, workspace: Workspace): Promise<CallerMatch[]> {
  const k = phoneKey(String(phone || '').replace(/^whatsapp:/, '').trim())
  if (!k) return []
  const ck = `${workspace}|${k}`
  const hit = matchCache.get(ck)
  if (hit && Date.now() - hit.at < MATCH_TTL_MS) return hit.value
  const p = matchUncached(k, workspace)
  matchCache.set(ck, { at: Date.now(), value: p })
  if (matchCache.size > 200) for (const [key, v] of matchCache) if (Date.now() - v.at >= MATCH_TTL_MS) matchCache.delete(key)
  return p.catch((e) => { matchCache.delete(ck); throw e })
}

async function matchUncached(k: string, workspace: Workspace): Promise<CallerMatch[]> {
  const sites = workspaceSites(workspace)
  const pattern = `%${k.split('').join('%')}%`
  const [leadsRes, rowsRes] = await Promise.all([
    supabase.from('leads').select('id, site_id, phone, name, message, created_at')
      .in('site_id', sites).ilike('phone', pattern).order('created_at', { ascending: false }).limit(MATCH_CAP),
    // Corrections, contact rows and chat captures that carry this number.
    supabase.from('chat_logs').select('session_id, site_id, created_at')
      .in('site_id', sites).in('role', [CRM_FIELD_ROLE, CONTACT_ROLE, LEAD_CAPTURE_ROLE]).ilike('message', pattern)
      .order('created_at', { ascending: false }).limit(MATCH_CAP),
  ])
  type Base = { siteId: string; name: string; createdAt: string; placeholder: boolean; phone: string }
  const base = new Map<string, Base>()
  for (const l of leadsRes.data ?? []) {
    base.set(quoteSessionId(String(l.id)), { siteId: String(l.site_id), name: String(l.name ?? '').trim(), createdAt: String(l.created_at), placeholder: isCallLeadMessage(l.message), phone: String(l.phone ?? '') })
  }
  const other = new Map<string, { siteId: string; at: string }>()
  for (const r of rowsRes.data ?? []) if (!other.has(r.session_id)) other.set(r.session_id, { siteId: String(r.site_id), at: String(r.created_at) })
  const ids = [...new Set([...base.keys(), ...other.keys()])].slice(0, 200)
  if (!ids.length) return []
  const missing = ids.filter((id) => !base.has(id) && id.startsWith('quote-')).map((id) => id.slice(6))
  for (let i = 0; i < missing.length; i += 100) {
    const { data } = await supabase.from('leads').select('id, site_id, phone, name, message, created_at').in('id', missing.slice(i, i + 100))
    for (const l of data ?? []) base.set(quoteSessionId(String(l.id)), { siteId: String(l.site_id), name: String(l.name ?? '').trim(), createdAt: String(l.created_at), placeholder: isCallLeadMessage(l.message), phone: String(l.phone ?? '') })
  }
  type Eff = { override?: string; contactPhone: string; capturePhone: string; nameOverride?: string; contactName: string; captureName: string }
  const eff = new Map<string, Eff>()
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await supabase.from('chat_logs').select('session_id, role, message')
      .in('session_id', ids.slice(i, i + 100)).in('role', [CRM_FIELD_ROLE, CONTACT_ROLE, LEAD_CAPTURE_ROLE])
      .order('created_at', { ascending: true }).limit(1000)
    for (const r of data ?? []) {
      const e = eff.get(r.session_id) ?? { contactPhone: '', capturePhone: '', contactName: '', captureName: '' }
      if (r.role === CONTACT_ROLE) {
        const c = parseContact(r.message); if (c.phone) e.contactPhone = c.phone; if (c.name) e.contactName = c.name
      } else if (r.role === LEAD_CAPTURE_ROLE) {
        const c = parseLeadCapture(r.message); if (c?.phone) e.capturePhone = c.phone; if (c?.name) e.captureName = c.name
      } else {
        const f = parseCrmField(r.message)
        if (f?.field === 'phone') e.override = String(f.value ?? '').trim()      // '' clears it on purpose
        else if (f?.field === 'name') e.nameOverride = String(f.value ?? '').trim()
      }
      eff.set(r.session_id, e)
    }
  }
  const out: CallerMatch[] = []
  for (const id of ids) {
    const b = base.get(id)
    const e = eff.get(id)
    const current = e?.override ?? (e?.contactPhone || e?.capturePhone || b?.phone || '')
    if (phoneKey(current) !== k) continue
    const o = other.get(id)
    out.push({
      sessionId: id, siteId: b?.siteId ?? o?.siteId ?? '',
      name: (e?.nameOverride || (e?.contactName || e?.captureName || b?.name || '')).trim(),
      createdAt: b?.createdAt ?? o?.at ?? '',
      placeholder: b?.placeholder ?? false,
    })
  }
  return out.sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
}

// ── The card ────────────────────────────────────────────────────────────────
export interface CallerCard {
  line: CallLine | null
  /** Formatted with its country code; last 3 digits only for a contact-restricted member. */
  phone: string
  phoneHidden: boolean
  country: string
  /** null = nobody in this workspace has this number. */
  lead: {
    id: string; name: string; siteId: string; siteName: string; domain: string
    owner: string | null; ownerName: string; tier: string
    canOpen: boolean
    placeholder: boolean
  } | null
  more: number
}

const CHECK_CAP = 10

export async function callerCardFor(member: Member, from: string, to: string): Promise<CallerCard> {
  const workspace = member.workspace
  const caller = String(from || '').replace(/^whatsapp:/, '').trim()
  const fmt = formatPhone(caller)
  const hide = !canSeeContacts(member)
  const [line, matches] = await Promise.all([lineFor(to, workspace), matchCaller(caller, workspace)])
  const base = {
    line,
    phone: hide ? maskPhoneTail(caller) : (fmt.display || caller),
    phoneHidden: hide,
    country: fmt.country,
  }
  if (!matches.length) return { ...base, lead: null, more: 0 }
  const checked = await Promise.all(matches.slice(0, CHECK_CAP).map(async (m) => ({
    ...m, canOpen: (await guardLeadAccess(member, m.sessionId).catch(() => ({ ok: false as const }))).ok,
  })))
  const p = pickPrimary(checked)!
  const [state, tier, names, siteName] = await Promise.all([
    currentStateForIds([p.sessionId]),
    hasFeature(workspace, 'leadtier') ? readLeadTier(p.sessionId).catch(() => null) : Promise.resolve(null),
    storedMemberNames().catch(() => new Map<string, string>()),
    siteNames([p.siteId]),
  ])
  const owner = state.get(p.sessionId)?.owner ?? defaultOwnerForSite(p.siteId)
  return {
    ...base,
    lead: {
      id: p.sessionId,
      name: hide ? (scrubText(p.name) ?? '') : p.name,
      siteId: p.siteId, siteName: siteName.get(p.siteId) ?? p.siteId, domain: SITE_DOMAINS[p.siteId] ?? '',
      owner, ownerName: owner ? (names.get(owner.toLowerCase()) || agentDisplayName(owner)) : '',
      tier: tier?.tier ? LEAD_TIER_LABEL[tier.tier] : '',
      canOpen: p.canOpen,
      placeholder: p.placeholder && !p.name,
    },
    more: matches.length - 1,
  }
}
