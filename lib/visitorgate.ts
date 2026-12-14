// The checks a PUBLIC write from a website visitor goes through: the chat
// (/api/chat), the widget's lead form (/api/lead) and a visitor's file
// (/api/upload). Before 14 Dec 2026 only /api/chat carried the geo-block and
// the IP blocklist, and none of the three checked the site or the session, so
// anyone could post straight at them:
//
//   • the site must be one of ours (a workspace site, or one configured in the
//     `sites` table) — an invented site id is refused;
//   • the session id must look like a visitor's (the widget's own UUIDs): never
//     a lead RECORD id (`quote-<lead id>`) or a reserved `zeeops-…` session, which
//     a visitor has no business writing into;
//   • a session that already exists must belong to this same site, so a chat of
//     one team cannot be written into by naming another team's site id;
//   • geo-block and IP blocklist, exactly as /api/chat applies them.
//
// `silent` means: answer as if it worked and store nothing — the shape /api/chat
// already uses for a blocked visitor.

import { siteWorkspace, isWidgetBlocked } from './workspaces'
import { resolveCountryCode } from './geo'
import { getBlockedIps, requestIp } from './blocklist'
import { supabase } from './supabase'

export type VisitorGate =
  | { ok: true; country: string; geoBlocked: boolean; ipBlocked: boolean }
  | { ok: false; silent: boolean; status: number; error: string }

/** A session id a visitor may write into. The widget mints UUIDs; anything of
 *  the same plain shape is allowed, the reserved prefixes never. */
export function isVisitorSessionId(sessionId: unknown): sessionId is string {
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 120) return false
  if (/^(quote-|zeeops-|zeedesk-|wizpack-)/i.test(sessionId)) return false
  return /^[A-Za-z0-9_-]+$/.test(sessionId)
}

/** The site a session already belongs to: its first chat_logs row, else the
 *  live-visitor row the widget pings (a chat an agent opens before the visitor
 *  has typed). Null when neither exists. */
export async function existingSessionSite(sessionId: string): Promise<string | null> {
  // The FIRST row decides (ordered), so the answer cannot change from call to call.
  const { data } = await supabase.from('chat_logs').select('site_id').eq('session_id', sessionId).order('created_at', { ascending: true }).order('id', { ascending: true }).limit(1).maybeSingle()
  if (data?.site_id) return String(data.site_id)
  const { data: v } = await supabase.from('active_visitors').select('site_id').eq('session_id', sessionId).limit(1).maybeSingle()
  return v?.site_id ? String(v.site_id) : null
}

/** One of our sites: placed in a workspace, or at least configured in the
 *  `sites` table (a site whose widget is live before its workspace entry ships
 *  must not lose its first enquiries). */
export async function isOurSite(siteId: string): Promise<boolean> {
  if (!siteId || siteId.length > 100) return false
  if (siteWorkspace(siteId)) return true
  const { data } = await supabase.from('sites').select('site_id').eq('site_id', siteId).limit(1).maybeSingle()
  return !!data?.site_id
}

/**
 * `geo: 'label'` lets the caller keep a geo-blocked submission and label it
 * instead of dropping it (the lead form: a lead is never thrown away on a
 * guess). The same goes for the IP blocklist there: a blocked address can be a
 * shared carrier or office IP, so a FORM from it is kept and labelled; the
 * chat and uploads still drop it.
 */
export async function visitorGate(
  req: Request, siteId: unknown, sessionId: unknown, opts: { geo?: 'drop' | 'label'; needSession?: boolean } = {},
): Promise<VisitorGate> {
  if (typeof siteId !== 'string' || !(await isOurSite(siteId))) return { ok: false, silent: false, status: 404, error: 'Site not found' }
  const hasSession = sessionId !== undefined && sessionId !== null && sessionId !== ''
  if (opts.needSession && !hasSession) return { ok: false, silent: false, status: 400, error: 'Invalid session' }
  if (hasSession && !isVisitorSessionId(sessionId)) return { ok: false, silent: false, status: 400, error: 'Invalid session' }
  if (hasSession) {
    const owner = await existingSessionSite(sessionId as string)
    if (owner && owner !== siteId) return { ok: false, silent: false, status: 403, error: 'Forbidden' }
  }
  const ip = requestIp(req.headers)
  const ipBlocked = !!ip && (await getBlockedIps(siteWorkspace(siteId) ?? undefined)).has(ip)
  if (ipBlocked && opts.geo !== 'label') return { ok: false, silent: true, status: 200, error: 'blocked' }
  const country = await resolveCountryCode(req.headers)
  const geoBlocked = isWidgetBlocked(siteId, country)
  if (geoBlocked && opts.geo !== 'label') return { ok: false, silent: true, status: 200, error: 'blocked' }
  return { ok: true, country, geoBlocked, ipBlocked }
}
