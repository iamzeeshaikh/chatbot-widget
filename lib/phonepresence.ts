// What each member's computer last said about its phone (lib/callready.ts),
// packaging + ZeeDesk. Server only.
//
// Stored without DDL in `active_visitors`, one row per member on the reserved
// site ZEEOPS_PHONE_SITE (`session_id` = `agent-phone:<email>`, `page_url` =
// JSON { email, ws, ph }). A reserved site is in nobody's site scope, so every
// visitor query (they all filter by the member's sites) never sees these rows,
// and the duty heartbeat's attendance rows (AGENT_DUTY_SITE) are not touched:
// a phone report never adds working time.

import { supabase } from './supabase'
import { AGENT_DUTY_SITE } from './visitor'
import { cleanPhoneReport, mergeBeatPhone, parseBeatPhone, type BeatPhone, type PhoneReport } from './callready'
import type { Workspace } from './workspaces'

export const ZEEOPS_PHONE_SITE = 'zeeops-agent-phone'
const WINDOW_MS = 15 * 60 * 1000

const lc = (v: unknown) => String(v ?? '').trim().toLowerCase()
const ms = (ts: string | null | undefined) => {
  const s = String(ts ?? '')
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`)
  return Number.isFinite(t) ? t : 0
}

/** Keep one tab's report. Returns an error message, or null. */
export async function savePhoneReport(email: string, ws: Workspace, raw: unknown, nowMs = Date.now()): Promise<string | null> {
  const report: PhoneReport | null = cleanPhoneReport(raw)
  if (!report) return 'not a phone report'
  const id = `agent-phone:${lc(email)}`
  const { data: existing } = await supabase.from('active_visitors').select('page_url').eq('session_id', id).maybeSingle()
  let prev: BeatPhone | null = null
  try { prev = parseBeatPhone(JSON.parse(existing?.page_url ?? '{}').ph) } catch { prev = null }
  const ph = mergeBeatPhone(prev, report, nowMs)
  const { error } = await supabase.from('active_visitors').upsert({
    session_id: id,
    site_id: ZEEOPS_PHONE_SITE,
    page_url: JSON.stringify({ email: lc(email), ws, ph }),
    status: 'active',
    last_seen: new Date(nowMs).toISOString(),
  }, { onConflict: 'session_id' })
  return error?.message ?? null
}

export interface PhonePresence {
  /** Each member's phone state (absent = never said, e.g. a tab from before this change). */
  phones: Map<string, BeatPhone>
  /** The last sign of an open tab per member: a duty heartbeat or a phone report (epoch ms). */
  seen: Map<string, number>
}

/** Every member's phone state and last sign of life in this workspace (the last 15 minutes). Throws on a failed read. */
export async function loadPhonePresence(ws: Workspace, nowMs = Date.now()): Promise<PhonePresence> {
  const since = new Date(nowMs - WINDOW_MS).toISOString()
  const { data, error } = await supabase.from('active_visitors').select('site_id, page_url, last_seen')
    .in('site_id', [ZEEOPS_PHONE_SITE, AGENT_DUTY_SITE]).gte('last_seen', since).limit(2000)
  if (error) throw new Error(error.message)
  const phones = new Map<string, BeatPhone>()
  const seen = new Map<string, number>()
  for (const r of data ?? []) {
    let o: { email?: unknown; ws?: unknown; ph?: unknown } = {}
    try { o = JSON.parse(r.page_url ?? '{}') } catch { continue }
    const email = lc(o.email)
    if (!email || o.ws !== ws) continue
    const t = ms(r.last_seen)
    if (t > (seen.get(email) ?? 0)) seen.set(email, t)
    if (r.site_id === ZEEOPS_PHONE_SITE) {
      const ph = parseBeatPhone(o.ph)
      if (ph) phones.set(email, ph)
    }
  }
  return { phones, seen }
}
