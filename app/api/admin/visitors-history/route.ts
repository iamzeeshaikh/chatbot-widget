import { NextRequest, NextResponse } from 'next/server'
import { supabase, fetchAllPages, warnIfCapped } from '@/lib/supabase'
import { getMember, siteScope } from '@/lib/auth'
import { isOwnLeadsOnly, ownLeadsRefusal } from '@/lib/ownleads'
import { unpackVisitor, asUtcIso } from '@/lib/visitor'
import { findBurstKeys, burstKey } from '@/lib/botfilter'
import { getBlockedIps } from '@/lib/blocklist'
import { isClosingMessage } from '@/lib/closing'
import { classifyVisitors } from '@/lib/botua'
import { historyWindow } from '@/lib/visitwindow'
import { shared } from '@/lib/sharedcache'

export const dynamic = 'force-dynamic'

// Zendesk-style visitor history: every widget session of the last HISTORY_DAYS
// (live AND departed), newest first, workspace-scoped. Bot bursts are excluded
// with the same heuristic as the analytics chart, and each visitor carries a
// has_chat flag (did this session ever send a visitor message?) so the
// dashboard can jump straight to the conversation.
const HISTORY_DAYS = 7
const MAX_VISITOR_ROWS = 10000
const MAX_CHAT_ROWS = 20000
const HISTORY_SHARED_MS = 10_000

export async function GET(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ visitors: [] }, { status: 401 })
  // Own-leads-only (lib/ownleads.ts): this screen is about everybody's leads.
  if (isOwnLeadsOnly(member)) return ownLeadsRefusal({ visitors: [], blockedIps: [] })
  const scope = siteScope(member)
  const allowed = Array.from(scope)
  if (allowed.length === 0) return NextResponse.json({ visitors: [] })

  let startISO = new Date(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString()
  // Packaging + ZeeDesk (18 Dec 2026): ?from=&to= picks Karachi days, never a
  // span longer than the old 7 days (lib/visitwindow.ts), and every row says
  // whether it is a crawler / automated (lib/botua.ts). Sports: unchanged.
  const split = member.workspace !== 'sports'
  const win = split ? historyWindow(req.nextUrl.searchParams.get('from'), req.nextUrl.searchParams.get('to')) : null
  let endISO: string | null = null
  if (win) { startISO = win.from; endISO = win.to }

  const readAll = () => Promise.all([
    fetchAllPages<{
      session_id: string; site_id: string; page_url: string | null; user_agent: string | null
      device_type: string | null; browser: string | null; os: string | null
      country: string | null; city: string | null; status: string
      created_at: string; last_seen: string
    }>(
      () => {
        const q = supabase.from('active_visitors').select('*').in('site_id', allowed).gte('created_at', startISO)
        return (endISO ? q.lt('created_at', endISO) : q).order('created_at', { ascending: false })
      },
      MAX_VISITOR_ROWS),
    fetchAllPages<{ session_id: string; role: string; message: string }>(
      () => {
        const q = supabase.from('chat_logs').select('session_id, role, message').in('site_id', allowed)
          .in('role', ['user', 'visitor', 'admin']).gte('created_at', startISO)
        return (endISO ? q.lt('created_at', endISO) : q).order('created_at', { ascending: false })
      },
      MAX_CHAT_ROWS),
    supabase.from('sites').select('site_id, name, primary_color'),
  ])
  // Packaging + ZeeDesk (18 Dec 2026, lib/sharedcache.ts): each open Visitors
  // history re-reads up to 30,000 rows every 30 s. Members with the same sites
  // and the same days now share one read per server instance for 10 s; the
  // list was already a 30 s refresh, and the live list beside it is separate.
  // The rows are only read below (a copy is built per visitor). Sports: as before.
  const [visRows, chatRows, sitesRes] = split
    ? await shared(`visitors-history:${member.workspace}:${[...allowed].sort().join(',')}:${win ? `${win.fromDay}..${win.toDay}` : 'last7'}`, HISTORY_SHARED_MS, readAll)
    : await readAll()

  const blockedIps = await getBlockedIps(member.workspace)
  const stamped = visRows.map((v) => ({ v, ms: new Date(asUtcIso(v.created_at) ?? v.created_at).getTime() }))
  const bursts = findBurstKeys(stamped.map((s) => ({ userAgent: s.v.user_agent, tsMs: s.ms })))
  // Per-session chat state for agent accountability. chatRows are newest-first,
  // so the FIRST row seen per session is the conversation's latest real message:
  //   chatted        — the visitor sent at least one message
  //   awaiting_reply — the latest message is the visitor's (no agent reply yet),
  //                    UNLESS it's just a closing pleasantry ("Thank you!")
  //                    after an agent already replied — that chat is done.
  const chatted = new Set<string>()
  const hasAdmin = new Set<string>()
  const lastRole = new Map<string, string>()
  const lastMsg = new Map<string, string>()
  for (const r of chatRows) {
    if (r.role === 'user' || r.role === 'visitor') chatted.add(r.session_id)
    if (r.role === 'admin') hasAdmin.add(r.session_id)
    if (!lastRole.has(r.session_id)) { lastRole.set(r.session_id, r.role); lastMsg.set(r.session_id, r.message) }
  }
  if (split) {
    warnIfCapped('visitors-history: active_visitors', visRows.length, MAX_VISITOR_ROWS)
    warnIfCapped('visitors-history: chat rows', chatRows.length, MAX_CHAT_ROWS)
  }
  const sites = sitesRes.data ?? []
  const kinds = split ? classifyVisitors(visRows) : null

  // Rows are newest-first; keep the first (most recent) row per session.
  const seen = new Set<string>()
  const visitors = []
  for (const { v, ms } of stamped) {
    if (bursts.has(burstKey(v.user_agent, ms))) continue
    if (seen.has(v.session_id)) continue
    seen.add(v.session_id)
    const site = sites.find((s) => s.site_id === v.site_id)
    const { page_url, page_title, referrer, visits, history, ip } = unpackVisitor(v.page_url)
    visitors.push({
      ip,
      ip_blocked: !!ip && blockedIps.has(ip),
      ...v,
      created_at: asUtcIso(v.created_at),
      last_seen: asUtcIso(v.last_seen),
      page_url, page_title, referrer, visits,
      // Browsing trail (chronological) + page count — feeds the hot-visitor
      // score and the expandable pages list. Capped to keep the payload small.
      pages: Math.max(history.length, page_url ? 1 : 0),
      history: history.slice(-15),
      site_name: site?.name ?? v.site_id,
      primary_color: site?.primary_color ?? '#2563eb',
      // Anyone who chatted is a person, whatever their browser says: a
      // conversation is never hidden behind "Show crawlers".
      ...(kinds ? (() => { const k = chatted.has(v.session_id) ? undefined : kinds.get(v.session_id); return { is_bot: k?.kind === 'bot', automated_reason: k?.kind === 'automated' ? k.reason ?? 'automated' : null } })() : {}),
      has_chat: chatted.has(v.session_id),
      awaiting_reply: chatted.has(v.session_id) && lastRole.get(v.session_id) !== 'admin'
        && !(hasAdmin.has(v.session_id) && isClosingMessage(lastMsg.get(v.session_id))),
    })
  }

  // The blocklist goes to every member now that any of them can set one —
  // withholding it would have left an agent's own block invisible to them, and
  // the list is already scoped to their workspace.
  return NextResponse.json({
    visitors, blockedIps: Array.from(blockedIps).sort(),
    ...(win ? { window: { from: win.fromDay, to: win.toDay, clamped: win.clamped } } : {}),
  })
}
