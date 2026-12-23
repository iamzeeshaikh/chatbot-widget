// Gmail-started leads: the rules (lib/convoleadcore.ts) and Billing leaving the
// leads out (the real /api/admin/leads-billing route against a stubbed database).
// Run: npm run test:convolead
import assert from 'node:assert/strict'
import crypto from 'node:crypto'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test.invalid'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'
delete process.env.AUTH_SECRET

const core = await import('../lib/convoleadcore.ts')
const {
  CONVO_LEAD_PREFIX, CONVO_LEAD_LIKE, isConvoLead, matchesConvoLike, isBulkOrAuto, excludeSender, senderOf, candidatesFromHeaders,
  threadVerdict, siteFor, convoLeadMessage, inQuietWindow, rotateAgents, isOwnAddress,
} = core
type ConvoMsg = import('../lib/convoleadcore.ts').ConvoMsg
type HeaderMsg = import('../lib/convoleadcore.ts').HeaderMsg

let n = 0
const ok = (c: unknown, what: string) => { assert.ok(c, what); n++ }
const eq = <T,>(a: T, b: T, what: string) => { assert.deepEqual(a, b, what); n++ }

// ── the label Billing filters on ─────────────────────────────────────────────
const msg = convoLeadMessage({ firstSubject: 'Boxes for our shop', mailbox: 'agent@ours.test', messages: 3, run: 'convo-leads-2026-12-24', possibleSpam: false, firstBody: 'Hi, 500 boxes please' })
ok(msg.startsWith(CONVO_LEAD_PREFIX) && msg.startsWith('[Custom Quote] '), 'a quote-tagged lead (lists and Inbox treat it as one)')
ok(isConvoLead(msg) && matchesConvoLike(msg), 'recognised, and matched by the Billing pattern')
ok(!/[()[\]]/.test(CONVO_LEAD_LIKE), 'the pattern is safe for a PostgREST filter')
for (const m of ['[Custom Quote] Multi-Step Quote Request\n\nName: X', '[Custom Quote] Emailed info@ directly — boxes', '[Checkout] New Order #6453', '[Custom Quote] Started a chat in Gmail about boxes']) {
  ok(!matchesConvoLike(m), `an ordinary lead is never caught: ${m.slice(0, 40)}`)
}
ok(convoLeadMessage({ firstSubject: 'x', mailbox: 'a@b.test', messages: 1, run: 'r', possibleSpam: true, firstBody: '' }).includes('[Possible spam]'), 'unsure ones say so')

// ── who is never a customer ──────────────────────────────────────────────────
const dir = {
  colleagues: new Set(['agent@ours.test', 'colleague@gmail.com']),
  ownDomains: new Set(['ours.test', 'oursite.test']),
  vendors: new Set(['seller@vendor.test']),
}
const h = (o: Record<string, string> = {}) => ({ from: 'Jane <jane@buyer.test>', to: 'agent@ours.test', subject: 'Need 500 mailer boxes', ...o })
eq(excludeSender('jane@buyer.test', h(), dir), null, 'a buyer passes')
eq(excludeSender('colleague@gmail.com', h(), dir), 'colleague_or_own', 'a colleague (by address, even on a free mailbox)')
eq(excludeSender('x@sub.oursite.test', h(), dir), 'colleague_or_own', 'our own domains and their subdomains')
eq(excludeSender('no-reply@shop.test', h(), dir), 'system_or_notification', 'no-reply')
eq(excludeSender('calendar-notification@google.com', h(), dir), 'system_or_notification', 'calendar notices')
eq(excludeSender('a@dhl.com', h(), dir), 'courier_or_print_vendor', 'couriers')
eq(excludeSender('sales@factory.cn', h(), dir), 'supplier_domain', 'supplier domains')
eq(excludeSender('seller@vendor.test', h(), dir), 'known_vendor', 'the intake already dropped them as spam')
eq(excludeSender('hello@brand.test', h({ 'list-unsubscribe': '<mailto:x>' }), dir), 'newsletter_or_bulk', 'List-Unsubscribe')
eq(excludeSender('jo@brand.test', h({ precedence: 'bulk' }), dir), 'newsletter_or_bulk', 'Precedence: bulk')
eq(excludeSender('jo@brand.test', h({ 'auto-submitted': 'auto-replied' }), dir), 'newsletter_or_bulk', 'auto replies')
eq(excludeSender('jo@brand.test', h({ subject: 'Invitation: Call @ Tue' }), dir), 'newsletter_or_bulk', 'calendar invitations')
eq(excludeSender('jo@brand.test', h({ 'content-type': 'multipart/alternative; text/calendar' }), dir), 'newsletter_or_bulk', 'calendar content')
eq(excludeSender('jo@agency.test', h({ subject: 'Guest post on your site' }), dir), 'pitch_subject', 'pitches')
ok(!isBulkOrAuto({ 'auto-submitted': 'no', subject: 'Order' }), 'Auto-Submitted: no is a person')
ok(isOwnAddress('not-an-address', dir), 'no @ is never a customer')

// ── a customer relayed by our own Google Group ──────────────────────────────
const relay = (a: string) => /-all@ours\.test$/.test(a)
eq(senderOf({ from: "'Jane' via all-sites <team-all@ours.test>", 'reply-to': 'jane@buyer.test' }, relay), { email: 'jane@buyer.test', name: "'Jane'" }, 'the customer behind a group relay')
eq(senderOf({ from: 'Jane <jane@buyer.test>' }, relay).email, 'jane@buyer.test', 'a plain sender')

// ── headers: per thread the agent also wrote in ─────────────────────────────
const hm = (id: string, thread: string, at: string, headers: Record<string, string>): HeaderMsg => ({ id, threadId: thread, at, labelIds: ['INBOX'], headers })
const { candidates, excluded } = candidatesFromHeaders([
  hm('1', 't1', '2026-12-22T10:00:00Z', h()),
  hm('2', 't1', '2026-12-22T12:00:00Z', h({ subject: 'Re: Need 500' })),
  hm('3', 't2', '2026-12-22T10:00:00Z', h({ from: 'hello@brand.test', 'list-id': 'x' })),
  hm('4', 't2', '2026-12-22T11:00:00Z', h({ from: 'hello@brand.test', 'list-id': 'x' })),
  hm('5', 't3', '2026-12-22T10:00:00Z', h({ from: 'colleague@gmail.com' })),
  hm('6', 't4', '2026-12-22T10:00:00Z', h({ from: 'Bob <bob@other.test>' })),
], new Set(['t1', 't2', 't3']), dir, relay)
eq(candidates.map((c) => [c.customer, c.threadId]), [['jane@buyer.test', 't1']], 'one candidate per thread, only the clean one')
eq(excluded, { newsletter_or_bulk: 1, colleague_or_own: 1, not_two_way: 1 }, 'each excluded address counted once; a thread the agent never wrote in is skipped')

// ── the full thread ─────────────────────────────────────────────────────────
const now = new Date('2026-12-24T00:00:00Z')
const cm = (o: Partial<ConvoMsg>): ConvoMsg => ({ gmailId: Math.random().toString(36).slice(2), threadId: 't1', messageId: '', inReplyTo: null, sent: false, from: 'Jane <jane@buyer.test>', fromName: 'Jane', to: 'agent@ours.test', cc: '', subject: 'Need boxes', at: '2026-12-22T10:00:00Z', bulk: false, body: 'hi', files: [], ...o })
const t = [cm({}), cm({ sent: true, from: 'agent@ours.test', at: '2026-12-22T11:00:00Z' }), cm({ from: 'cc@third.test', at: '2026-12-22T11:30:00Z' }), cm({ at: '2026-12-22T12:00:00Z' })]
const v = threadVerdict(t, 'jane@buyer.test', now, 3)
ok(v.ok && v.msgs.length === 3, 'customer started, agent answered: kept, third parties left out')
eq(threadVerdict([cm({ sent: true, from: 'agent@ours.test' }), cm({ at: '2026-12-22T12:00:00Z' })], 'jane@buyer.test', now, 3), { ok: false, why: 'started_by_us' }, 'a thread we started is never a lead here')
eq(threadVerdict([cm({ sent: true, from: 'agent@ours.test', subject: 'Guest post offer' }), cm({ at: '2026-12-22T12:00:00Z' })], 'jane@buyer.test', now, 3), { ok: false, why: 'our_seo_outreach' }, 'our own outreach')
eq(threadVerdict([cm({})], 'jane@buyer.test', now, 3), { ok: false, why: 'no_reply_from_agent' }, 'the agent never answered')
eq(threadVerdict([cm({ at: '2026-12-10T10:00:00Z' }), cm({ sent: true, from: 'agent@ours.test', at: '2026-12-11T10:00:00Z' })], 'jane@buyer.test', now, 3), { ok: false, why: 'not_live' }, 'nothing inside the window')

// ── the site ────────────────────────────────────────────────────────────────
const siteOfDomain = (d: string) => ({ 'oursite.test': 'site-a', 'other.test': 'site-b', 'ours.test': 'site-home' } as Record<string, string>)[d] ?? null
eq(siteFor({ customerTo: 'info@oursite.test', agentFroms: [], mailbox: 'agent@ours.test', siteOfDomain, allowed: new Set(['site-a', 'site-home']) }), 'site-a', 'the site address the customer wrote to')
eq(siteFor({ customerTo: 'agent@ours.test', agentFroms: ['Agent <agent@oursite.test>'], mailbox: 'agent@ours.test', siteOfDomain, allowed: new Set(['site-a']) }), 'site-a', 'else the alias the agent answered from')
eq(siteFor({ customerTo: 'agent@ours.test', agentFroms: [], mailbox: 'agent@ours.test', siteOfDomain, allowed: new Set(['site-home']) }), 'site-home', 'else the mailbox domain')
eq(siteFor({ customerTo: 'info@other.test', agentFroms: [], mailbox: 'x@nowhere.test', siteOfDomain, allowed: new Set(['site-a']) }), null, 'a site outside the agent workspace / sites: no lead')

// ── quiet hour and rotation ─────────────────────────────────────────────────
ok(inQuietWindow(new Date('2026-12-23T23:00:00Z')) && inQuietWindow(new Date('2026-12-24T01:59:00Z')), '04:00-06:59 PKT')
ok(!inQuietWindow(new Date('2026-12-24T02:00:00Z')) && !inQuietWindow(new Date('2026-12-23T22:59:00Z')), 'not 07:00 or 03:59 PKT')
eq(rotateAgents([{ email: 'c' }, { email: 'a' }, { email: 'b' }], 'a').map((x) => x.email), ['b', 'c'], 'carries on after the cursor')

// ── Billing leaves them out (the real route, a stubbed database) ────────────
type Lead = { id: string; site_id: string; name: string | null; email: string | null; phone: string | null; message: string; created_at: string }
let LEADS: Lead[] = []
const likeRe = (p: string) => new RegExp(`^${p.split('%').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'is')
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = new URL(String(input instanceof Request ? input.url : input))
  if (u.host !== 'db.test.invalid') throw new Error(`request left the test: ${u}`)
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': '0-0/*' } })
  if ((init?.method ?? 'GET') !== 'GET') return json([])
  if (u.pathname !== '/rest/v1/leads') return json([])
  let rows = LEADS.slice()
  for (const [k, raw] of u.searchParams) {
    if (!['message', 'created_at', 'email', 'site_id', 'id'].includes(k)) continue
    const neg = raw.startsWith('not.')
    const [op, ...rest] = (neg ? raw.slice(4) : raw).split('.')
    const val = rest.join('.')
    const test = (r: Lead) => {
      const f = String((r as Record<string, unknown>)[k] ?? '')
      if (op === 'ilike') return likeRe(val).test(f)
      if (op === 'gte') return f >= val
      if (op === 'lt') return f < val
      if (op === 'eq') return f === val
      if (op === 'in') return val.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"|"$/g, '')).includes(f)
      return true
    }
    rows = rows.filter((r) => (neg ? !test(r) : test(r)))
  }
  const off = Number(u.searchParams.get('offset') ?? 0), lim = Number(u.searchParams.get('limit') ?? 100000)
  return json(rows.slice(off, off + lim))
}) as typeof fetch

const { GET } = await import('../app/api/admin/leads-billing/route.ts')
const { NextRequest } = await import('next/server')
const { PACKAGING_SITES } = await import('../lib/workspaces.ts')
const site = PACKAGING_SITES[0]
const d = Buffer.from(JSON.stringify({ t: 'h', e: 'packaging@zeeops.dev', iat: Math.floor(Date.now() / 1000) })).toString('base64url')
const cookie = `zee-session=${d}.${crypto.createHmac('sha256', 'test-key').update(d).digest('base64url')}`
const bill = async () => {
  const r = await GET(new NextRequest('http://localhost/api/admin/leads-billing?from=2026-12-01T00:00:00.000Z&to=2027-01-01T00:00:00.000Z', { headers: { cookie } }))
  assert.equal(r.status, 200, 'billing answers')
  const j = await r.json() as { billable: number; total: number; leads: unknown[] }
  if (process.env.DEBUG_BILL) console.log(JSON.stringify(j).slice(0, 1500))
  return { billable: j.billable, total: j.total, rows: j.leads.length }
}
const base: Lead[] = [
  { id: '11111111-1111-4111-8111-111111111111', site_id: site, name: 'A', email: 'a@buyer-one.test', phone: null, message: '[Custom Quote] Multi-Step Quote Request', created_at: '2026-12-05T10:00:00' },
  { id: '22222222-2222-4222-8222-222222222222', site_id: site, name: 'B', email: 'b@buyer-two.test', phone: null, message: '[Custom Quote] Emailed info@ directly — boxes', created_at: '2026-12-06T10:00:00' },
  { id: '33333333-3333-4333-8333-333333333333', site_id: site, name: 'C', email: 'c@buyer.test', phone: null, message: '[Checkout] New Order #6453', created_at: '2026-12-07T10:00:00' },
]
LEADS = base
const before = await bill()
ok(before.billable === 2 && before.total >= 3, `the stub bills ordinary leads (billable ${before.billable}, total ${before.total})`)
LEADS = [...base,
  { id: '44444444-4444-4444-8444-444444444444', site_id: site, name: 'D', email: 'd@buyer-four.test', phone: null, message: msg, created_at: '2026-12-20T10:00:00' },
  { id: '55555555-5555-4555-8555-555555555555', site_id: site, name: 'E', email: 'e@buyer-five.test', phone: null, message: convoLeadMessage({ firstSubject: 'Cups', mailbox: 'x@ours.test', messages: 2, run: 'r', possibleSpam: true, firstBody: '' }), created_at: '2026-12-21T10:00:00' },
]
const after = await bill()
eq(after, before, 'two Gmail-started leads change nothing in Billing (billable, total, rows)')

// The month-end report reads the same leads: every quote-lead query there leaves them out too.
{
  const fs = await import('node:fs')
  for (const f of ['lib/report.ts', 'app/api/admin/leads-billing/route.ts']) {
    const src = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    const quoteReads = src.split('\n').map((l, i, all) => [l, all.slice(i, i + 3).join(' ')]).filter(([l]) => l.includes("ilike('message', `${QUOTE_TAG}%`)"))
    ok(quoteReads.length > 0 && quoteReads.every(([, around]) => around.includes('CONVO_LEAD_LIKE')), `${f}: every quote-lead read excludes them (${quoteReads.length})`)
  }
}

console.log(`gmail-started leads: ${n} checks passed`)
