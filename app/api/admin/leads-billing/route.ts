import { NextRequest, NextResponse } from 'next/server'
import { supabase, inChunks, fetchAllPagesSerial, warnIfCapped } from '@/lib/supabase'
import { getMember, siteScope } from '@/lib/auth'
import { canSeeContacts, maskEmail, maskPhone, scrubText } from '@/lib/pii'
import { LEAD_CAPTURE_ROLE, parseLeadCapture, LEAD_TRACKED_SITES } from '@/lib/leadtracking'
import { LEAD_STATUS_ROLE, parseLeadStatus, type LeadStatus } from '@/lib/leadstatus'
import { REPLY_AUTHOR_ROLE, parseReplyAuthor } from '@/lib/replyauthor'
import { unpackVisitor } from '@/lib/visitor'
import { notALeadSessions } from '@/lib/notalead'
import { QUOTE_TAG, CHECKOUT_TAG, stripQuoteTag, quoteSessionId } from '@/lib/quoteintake'
import { billableKey } from '@/lib/billablekey'
import { CONVO_LEAD_LIKE } from '@/lib/convoleadcore'
import { isOwnLeadsOnly, ownedSessions } from '@/lib/ownleads'
import { CRM_STAGE_ROLE } from '@/lib/crm'
import { foldStageRows } from '@/lib/leadstate'

export const dynamic = 'force-dynamic'

// Billing report: captured leads for a date range, scoped to the member's sites
// (so it's workspace-isolated and respects assigned-site access). Reads the
// no-DDL lead_capture control rows from chat_logs.
export async function GET(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const scope = siteScope(member)

  const fromParam = req.nextUrl.searchParams.get('from')
  const toParam = req.nextUrl.searchParams.get('to')
  // Default window: the current calendar month in Pakistan time (the client
  // always passes explicit from/to, so this only matters as a defensive
  // fallback — but it must agree with PKT, not the server's own UTC clock).
  const nowPkt = new Date(Date.now() + 5 * 60 * 60 * 1000)
  const y = nowPkt.getUTCFullYear(), m = nowPkt.getUTCMonth()
  const pad = (n: number) => String(n).padStart(2, '0')
  const from = fromParam || new Date(`${y}-${pad(m + 1)}-01T00:00:00+05:00`).toISOString()
  const to = toParam || new Date(`${m === 11 ? y + 1 : y}-${pad(m === 11 ? 1 : m + 2)}-01T00:00:00+05:00`).toISOString()

  // Every lead list on this page is read in pages. A plain select returns 1,000
  // rows at most and says nothing, and these are the rows the month's billable
  // count is made of: 899 leads arrived in October 2026 across all sites, so
  // the next busy month — or any range longer than a month — would have been
  // billed short without a word.
  const PERIOD_ROW_CAP = 50000
  type CaptureRow = { session_id: string; site_id: string; message: string; created_at: string }
  type LeadRow = { id: string; site_id: string; name: string | null; email: string | null; phone: string | null; message: string | null; created_at: string }
  const [captureList, quoteList, checkoutList, sitesRes] = await Promise.all([
    fetchAllPagesSerial<CaptureRow>(() => supabase
      .from('chat_logs')
      .select('session_id, site_id, message, created_at')
      .eq('role', LEAD_CAPTURE_ROLE)
      .gte('created_at', from)
      .lt('created_at', to)
      .order('created_at', { ascending: false }).order('id', { ascending: true }), PERIOD_ROW_CAP),
    // Custom-quote leads (WordPress form emails, ingested via the Google Apps
    // Script → /api/quote-intake — see lib/quoteintake.ts). Same `leads`
    // table the bot's own qualification writes to, told apart by the message
    // prefix since there's no separate table/column for it.
    fetchAllPagesSerial<LeadRow>(() => supabase
      .from('leads')
      .select('id, site_id, name, email, phone, message, created_at')
      .ilike('message', `${QUOTE_TAG}%`)
      // Leads made from a Gmail conversation an agent was already having: never billable (lib/convoleadcore.ts).
      .not('message', 'ilike', CONVO_LEAD_LIKE)
      .gte('created_at', from)
      .lt('created_at', to)
      .order('created_at', { ascending: false }).order('id', { ascending: true }), PERIOD_ROW_CAP),
    // Checkout leads (WooCommerce cart orders, same Gmail → Apps Script path).
    // They belong in the period TOTAL and in the per-site breakdown, but must
    // never reach the Billable figure — a completed sale isn't a lead the
    // agency generated, so charging per-lead for it would be wrong.
    fetchAllPagesSerial<LeadRow>(() => supabase
      .from('leads')
      .select('id, site_id, name, email, phone, message, created_at')
      .ilike('message', `${CHECKOUT_TAG}%`)
      .gte('created_at', from)
      .lt('created_at', to)
      .order('created_at', { ascending: false }).order('id', { ascending: true }), PERIOD_ROW_CAP),
    supabase.from('sites').select('site_id, name'),
  ])
  warnIfCapped('billing: chat leads', captureList.length, PERIOD_ROW_CAP)
  warnIfCapped('billing: quote leads', quoteList.length, PERIOD_ROW_CAP)
  warnIfCapped('billing: checkout leads', checkoutList.length, PERIOD_ROW_CAP)

  const siteName: Record<string, string> = {}
  for (const s of sitesRes.data ?? []) siteName[s.site_id] = s.name

  // Only sites the member can access (workspace + assigned-site isolation).
  const rows = captureList.filter((r) => scope.has(r.site_id))
  const quoteRows = quoteList.filter((r) => scope.has(r.site_id))
  const checkoutRows = checkoutList.filter((r) => scope.has(r.site_id))

  // Enrichment for the period's lead sessions (queried by session id, NOT the
  // date window — a status can be set long after the lead was captured):
  //   status   — latest lead_status control row per session
  //   agent    — the member with the most attributed replies in the session
  //   origin   — country + referrer from the visitor row (where the lead came from)
  // ['-'] placeholder keeps .in() valid when the period has no leads. Quote
  // leads' synthetic session ids are included so a lead_status row set on one
  // (via the same /api/admin/lead-status endpoint chat leads use) is picked up
  // below — author/origin lookups simply find nothing for them, which is
  // correct: a quote lead has no chat session or agent reply attached.
  const quoteSessionIds = [...quoteRows, ...checkoutRows].map((r) => quoteSessionId(r.id))
  const sessionIds = (rows.length || quoteSessionIds.length)
    ? Array.from(new Set([...rows.map((r) => r.session_id), ...quoteSessionIds])) : ['-']
  const prevFrom = new Date(new Date(from).getTime() - (new Date(to).getTime() - new Date(from).getTime())).toISOString()
  const [statusRes, authorRes, visRes, prevRes, prevQuoteRes, prevCheckoutRes] = await Promise.all([
    // Chunked: a period's worth of ids is far too long for one URL (lib/supabase.ts).
    inChunks(sessionIds, (ids) => supabase.from('chat_logs').select('session_id, message, created_at')
      .eq('role', LEAD_STATUS_ROLE).in('session_id', ids)
      .order('created_at', { ascending: true })),
    inChunks(sessionIds, (ids) => supabase.from('chat_logs').select('session_id, message')
      .eq('role', REPLY_AUTHOR_ROLE).in('session_id', ids)),
    inChunks(sessionIds, (ids) => supabase.from('active_visitors').select('session_id, country, page_url')
      .in('session_id', ids)),
    // Previous period's lead count, for the month-over-month comparison.
    fetchAllPagesSerial<{ session_id: string; site_id: string }>(() => supabase.from('chat_logs').select('session_id, site_id')
      .eq('role', LEAD_CAPTURE_ROLE).gte('created_at', prevFrom).lt('created_at', from)
      .order('created_at', { ascending: true }).order('id', { ascending: true }), PERIOD_ROW_CAP).then((data) => ({ data })),
    fetchAllPagesSerial<{ site_id: string }>(() => supabase.from('leads').select('site_id')
      .ilike('message', `${QUOTE_TAG}%`).not('message', 'ilike', CONVO_LEAD_LIKE).gte('created_at', prevFrom).lt('created_at', from)
      .order('created_at', { ascending: true }).order('id', { ascending: true }), PERIOD_ROW_CAP).then((data) => ({ data })),
    // Kept as its own query rather than an .or() — the tags contain spaces and
    // brackets, which PostgREST's or() filter syntax would need escaping for.
    fetchAllPagesSerial<{ site_id: string }>(() => supabase.from('leads').select('site_id')
      .ilike('message', `${CHECKOUT_TAG}%`).gte('created_at', prevFrom).lt('created_at', from)
      .order('created_at', { ascending: true }).order('id', { ascending: true }), PERIOD_ROW_CAP).then((data) => ({ data })),
  ])

  const statusBySession = new Map<string, LeadStatus>()
  for (const r of statusRes?.data ?? []) {
    const s = parseLeadStatus(r.message)
    if (s) statusBySession.set(r.session_id, s.status) // ascending → last wins
  }
  // The team's own verdict on a lead, from its pipeline stage. "Duplicate" is a
  // customer already counted (often LAST month, which the same-month overlap
  // rule below cannot see) and "Manufacturer" is a supplier pitching us. Neither
  // is something to charge for (owner, 30 Nov 2026: 25 customers marked
  // duplicate were still in November's billable count).
  // Folded like the pipeline (lib/leadstate.ts foldStageRows): the Billing
  // tab's own status dropdown writes only lead_status, so a newer unpaired
  // lead_status row overrides an older Duplicate mark (reviewer, 2 Dec 2026).
  const stageRes = await inChunks(sessionIds, (ids) => supabase.from('chat_logs').select('session_id, role, message, created_at')
    .in('role', [CRM_STAGE_ROLE, LEAD_STATUS_ROLE]).in('session_id', ids).order('created_at', { ascending: true }).order('id', { ascending: true }))
  const markedOutBySession = new Map<string, 'duplicate' | 'manufacturer'>()
  for (const [sid, st] of foldStageRows((stageRes?.data ?? []) as { session_id: string; role: string; message: string; created_at: string }[])) {
    if (st.stage === 'duplicate' || st.stage === 'manufacturer') markedOutBySession.set(sid, st.stage)
  }
  // Agent = most replies in the session (ties go to the later replier).
  const agentBySession = new Map<string, string>()
  {
    const counts = new Map<string, Map<string, number>>()
    for (const r of authorRes?.data ?? []) {
      const a = parseReplyAuthor(r.message)
      if (!a?.email) continue
      let m = counts.get(r.session_id)
      if (!m) { m = new Map(); counts.set(r.session_id, m) }
      m.set(a.email, (m.get(a.email) ?? 0) + 1)
    }
    for (const [sid, m] of counts) {
      let best = ''; let bestN = -1
      for (const [email, n] of m) if (n >= bestN) { best = email; bestN = n }
      agentBySession.set(sid, best)
    }
  }
  const originBySession = new Map<string, { country: string | null; referrer: string | null }>()
  for (const v of visRes?.data ?? []) {
    const { referrer } = unpackVisitor(v.page_url)
    originBySession.set(v.session_id, { country: v.country ?? null, referrer })
  }
  const prevChatTotal = (prevRes?.data ?? []).filter((r) => scope.has(r.site_id)).length
  const prevQuoteTotal = (prevQuoteRes?.data ?? []).filter((r) => scope.has(r.site_id)).length
  const prevCheckoutTotal = (prevCheckoutRes?.data ?? []).filter((r) => scope.has(r.site_id)).length
  // Same mix as `total` below, so the month-over-month comparison is like-for-like.
  const prevTotal = prevChatTotal + prevQuoteTotal + prevCheckoutTotal

  const chatLeads = rows.map((r) => {
    const lead = parseLeadCapture(r.message)
    const origin = originBySession.get(r.session_id)
    return {
      session_id: r.session_id,
      site_id: r.site_id,
      site_name: siteName[r.site_id] ?? r.site_id,
      // null (not '') for a manual mark, so the UI can tell "no contact info
      // on purpose" apart from an empty string and label the row accordingly.
      email: lead?.email ?? null,
      name: lead?.name ?? null,
      phone: lead?.phone ?? null,
      // The capture timestamp; fall back to the row time for very old rows.
      captured_at: lead?.at || r.created_at,
      status: statusBySession.get(r.session_id) ?? ('new' as LeadStatus),
      agent: agentBySession.get(r.session_id) ?? null,
      country: origin?.country ?? null,
      referrer: origin?.referrer ?? null,
      source: 'chat' as const,
      // Admin manually marked this conversation as a lead — no email/name/
      // phone was ever captured, so it's not a parsing failure, it's meant
      // to have no contact info. Kept in the list (unlike a row that failed
      // to parse at all) so it still counts everywhere leads are totalled.
      manual: lead?.manual ?? false,
    }
  }).filter((l) => l.email || l.manual)

  // Custom-quote leads (WordPress form → Gmail → Apps Script → /api/quote-intake).
  // No chat session, so no agent/country/referrer — but status still works via
  // the same synthetic-session lead_status mechanism as chat leads.
  const quoteLeads = quoteRows.map((r) => {
    const sid = quoteSessionId(r.id)
    return {
      session_id: sid,
      site_id: r.site_id,
      site_name: siteName[r.site_id] ?? r.site_id,
      email: r.email ?? '',
      name: r.name ?? null,
      phone: r.phone ?? null,
      captured_at: r.created_at,
      status: statusBySession.get(sid) ?? ('new' as LeadStatus),
      agent: null as string | null,
      country: null as string | null,
      referrer: null as string | null,
      source: 'quote' as const,
      quote_message: stripQuoteTag(r.message),
    }
  }).filter((l) => l.email)

  // Checkout leads (WooCommerce orders). Shaped exactly like a quote lead so
  // the table/CSV/status machinery treats them identically — only `source`
  // differs, and that's what keeps them out of the billable count below.
  const checkoutLeads = checkoutRows.map((r) => {
    const sid = quoteSessionId(r.id)
    return {
      session_id: sid,
      site_id: r.site_id,
      site_name: siteName[r.site_id] ?? r.site_id,
      email: r.email ?? '',
      name: r.name ?? null,
      phone: r.phone ?? null,
      captured_at: r.created_at,
      status: statusBySession.get(sid) ?? ('new' as LeadStatus),
      agent: null as string | null,
      country: null as string | null,
      referrer: null as string | null,
      source: 'checkout' as const,
      quote_message: stripQuoteTag(r.message),
    }
  }).filter((l) => l.email)

  // Anything marked "not a lead" — a supplier pitching through the quote form,
  // a duplicate, a mistake — never reaches the billable count. It is the one
  // number a client actually pays against, so a pitch left in it is a charge
  // for something that was never a customer.
  const notLeads = await notALeadSessions(Array.from(scope))
  // Own-leads-only (lib/ownleads.ts): the Overview tiles count his leads only.
  const mine = isOwnLeadsOnly(member) ? await ownedSessions(member) : null
  const leads = [...chatLeads, ...quoteLeads, ...checkoutLeads]
    .filter((l) => !notLeads.has(l.session_id))
    .filter((l) => !mine || mine.has(l.session_id))
    .sort((a, b) => new Date(b.captured_at).getTime() - new Date(a.captured_at).getTime())

  // Billable count: the same customer sometimes contacts through both the
  // chat widget AND a quote-request email (e.g. fills the form, then also
  // chats minutes later) — that's one customer, and should be charged for
  // once. This dedupes by site + email (case-insensitive) across BOTH
  // sources without touching the Chat/Quote counts shown elsewhere, which
  // stay as raw per-channel totals on purpose. A manually-marked lead has no
  // email to dedupe by — falls back to its own session id, so it always
  // counts as its own billable lead rather than collapsing every manual
  // mark on a site into one (an empty string would otherwise be a shared key).
  // Checkout leads are excluded outright: they're completed cart orders, not
  // leads the agency generated, so they count in the period total but are never
  // charged for. `billableBase` is the population billable is deduped FROM, so
  // the UI can report the overlap removed without checkout skewing it.
  // A chat lead is TWO records: the chat session (the row billed here) and the
  // lead record made from it, which is the card the team actually works. The
  // session is marked Duplicate as "see the other card" while the customer is
  // live on that card: Ash Sletteland's chat row read Duplicate while his record
  // went contacted, quoted, won ($1,660), and the first version of this rule
  // dropped 20 such customers from November (1 Dec 2026). So a chat row marked
  // Duplicate still counts when the same site + email has a record made in this
  // period that is not itself Duplicate or Manufacturer, and none from an
  // earlier period (an earlier one means the customer was already counted).
  const suspects = leads.filter((l) => l.source === 'chat' && l.email && markedOutBySession.get(l.session_id) === 'duplicate')
  if (suspects.length) {
    // Case-insensitive: the record may hold "Jane@Shop.com" where the chat
    // captured "jane@shop.com". One small query per suspect (a few dozen a month).
    const esc = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`)
    const emails = Array.from(new Set(suspects.map((l) => String(l.email).trim().toLowerCase())))
    const sibs: { id: string; site_id: string; email: string | null; created_at: string }[] = []
    for (let i = 0; i < emails.length; i += 10) {
      const got = await Promise.all(emails.slice(i, i + 10).map((e) => supabase.from('leads').select('id, site_id, email, created_at').ilike('email', esc(e)).limit(50)))
      for (const g of got) sibs.push(...((g.data ?? []) as typeof sibs))
    }
    const sibStageRes = await inChunks(sibs.map((x) => quoteSessionId(x.id)), (ids) => supabase.from('chat_logs').select('session_id, role, message, created_at')
      .in('role', [CRM_STAGE_ROLE, LEAD_STATUS_ROLE]).in('session_id', ids).order('created_at', { ascending: true }).order('id', { ascending: true }))
    const sibStage = new Map<string, string>()
    for (const [sid, st] of foldStageRows((sibStageRes?.data ?? []) as { session_id: string; role: string; message: string; created_at: string }[])) sibStage.set(sid, st.stage)
    const fromMs = new Date(from).getTime()
    for (const l of suspects) {
      const mine = sibs.filter((x) => x.site_id === l.site_id && (x.email ?? '').toLowerCase() === String(l.email).toLowerCase())
      const earlier = mine.some((x) => new Date(/Z|[+-]\d\d:?\d\d$/.test(x.created_at) ? x.created_at : `${x.created_at}Z`).getTime() < fromMs)
      const live = mine.some((x) => { const st = sibStage.get(quoteSessionId(x.id)) ?? 'new'; return st !== 'duplicate' && st !== 'manufacturer' })
      if (!earlier && live) markedOutBySession.delete(l.session_id)
    }
  }
  const billableSource = leads.filter((l) => l.source !== 'checkout' && !markedOutBySession.has(l.session_id))
  const markedOut = leads.filter((l) => l.source !== 'checkout' && markedOutBySession.has(l.session_id)).length
  const billableKeys = new Set(billableSource.map((l) => billableKey(l.site_id, l.email, l.session_id)))
  const billable = billableKeys.size
  const billableBase = billableSource.length

  // Per-site breakdown.
  const bySiteMap: Record<string, number> = {}
  for (const l of leads) bySiteMap[l.site_id] = (bySiteMap[l.site_id] ?? 0) + 1
  const bySite = Object.entries(bySiteMap)
    .map(([site_id, count]) => ({ site_id, site_name: siteName[site_id] ?? site_id, count }))
    .sort((a, b) => b.count - a.count)

  // Tracked sites within the member's scope, for context in the UI.
  const trackedInScope = LEAD_TRACKED_SITES
    .filter((id) => scope.has(id))
    .map((id) => ({ site_id: id, site_name: siteName[id] ?? id }))

  // Pipeline breakdown for the summary chips.
  const byStatus: Record<string, number> = {}
  for (const l of leads) byStatus[l.status] = (byStatus[l.status] ?? 0) + 1

  // ── What leaves this endpoint, and to whom ────────────────────────────────
  // This is the Billing dataset: every lead of the month with its contact, its
  // status and the quote behind it — in other words, the customer list, and the
  // exact thing the CSV button downloads. From 2026-08-29 it is ADMIN-ONLY.
  //
  // It cannot simply 403 for everyone else, because the Overview tiles are
  // computed from the same fold (Total / Today / This Week / by-site / the
  // 7-day chart). Those need only WHEN a lead landed and WHICH site it was on.
  // So a non-admin gets exactly those two fields per row and nothing else — the
  // counts still add up, and there is no list to take away.
  //
  // Masked LAST, after the dedupe, for the admin path: billing counts a person
  // once per site by their email, so the real address has to survive until the
  // counting is done.
  const isAdmin = member.role === 'admin'
  const outLeads = !isAdmin
    ? leads.map((l) => ({
        session_id: l.session_id, site_id: l.site_id, site_name: l.site_name,
        captured_at: l.captured_at, source: l.source,
      }))
    : canSeeContacts(member)
      ? leads
      : leads.map((l) => ({
          ...l,
          name: l.name && (/@/.test(l.name) || /\d{7,}/.test(l.name)) ? scrubText(l.name) : l.name,
          email: maskEmail(l.email) ?? '',
          phone: maskPhone(l.phone),
          ...('quote_message' in l
            ? { quote_message: scrubText((l as { quote_message: string | null }).quote_message) }
            : {}),
        }))

  return NextResponse.json({
    from, to, total: leads.length,
    // The money-shaped numbers are the Billing tab's own; Overview never reads
    // them, so a non-admin has no reason to receive them either.
    billable: isAdmin ? billable : 0,
    billableBase: isAdmin ? billableBase : 0,
    markedOut: isAdmin ? markedOut : 0,
    prevTotal: isAdmin ? prevTotal : 0,
    byStatus: isAdmin ? byStatus : {},
    leads: outLeads.map((l) => (markedOutBySession.has(l.session_id) ? { ...l, markedOut: markedOutBySession.get(l.session_id) } : l)), bySite, trackedInScope,
  })
}
