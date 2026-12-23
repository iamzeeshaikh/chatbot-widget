// Gmail-started leads: the whole run (lib/convolead.ts) against a stubbed
// database and a stubbed mailbox. Every request is intercepted; nothing reaches
// a real service. Run: npm run test:convolead
import assert from 'node:assert/strict'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test.invalid'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'
delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY
delete process.env.GOOGLE_DWD_DOMAINS

const { PACKAGING_SITES, SPORTS_SITES } = await import('../lib/workspaces.ts')
const { SITE_DOMAINS } = await import('../lib/sitedomains.ts')
const { isLikelySpamQuote } = await import('../lib/quoteintake.ts')
const PK_SITE = PACKAGING_SITES.find((s) => SITE_DOMAINS[s])!
const PK_DOMAIN = SITE_DOMAINS[PK_SITE].replace(/^www\./, '')
const AGENT = `agent@${PK_DOMAIN}`
const SPORTS = `coach@${SITE_DOMAINS[SPORTS_SITES.find((s) => SITE_DOMAINS[s])!].replace(/^www\./, '')}`
const ADMIN = `boss@${PK_DOMAIN}`
const COLLEAGUE = `mate@${PK_DOMAIN}`

type Req = { method: string; path: string; params: URLSearchParams; body: string }
const reqs: Req[] = []
const leadsTable: { id: string; email: string; message: string }[] = [{ id: 'old', email: 'bob@known.test', message: '[Custom Quote] earlier' }]
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = new URL(String(input instanceof Request ? input.url : input))
  const method = (init?.method ?? 'GET').toUpperCase()
  const body = typeof init?.body === 'string' ? init.body : ''
  reqs.push({ method, path: u.pathname, params: u.searchParams, body })
  if (u.host !== 'db.test.invalid') throw new Error(`request left the test: ${u}`)
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } })
  const table = u.pathname.replace('/rest/v1/', '')
  if (method === 'POST') {
    if (table === 'leads') for (const r of JSON.parse(body)) leadsTable.push({ id: r.id, email: r.email, message: r.message })
    return new Response(null, { status: 201 })
  }
  if (method !== 'GET') return json([])
  const p = u.searchParams
  if (table === 'members') return json([
    { email: AGENT, workspace: 'packaging', role: 'standard', assigned_sites: [] },
    { email: COLLEAGUE, workspace: 'packaging', role: 'standard', assigned_sites: [] },
    { email: ADMIN, workspace: 'packaging', role: 'admin', assigned_sites: [] },
    { email: SPORTS, workspace: 'sports', role: 'standard', assigned_sites: [] },
  ])
  if (table === 'chat_logs') {
    if (p.get('role') === 'eq.gmail_token') return json([AGENT, ADMIN, SPORTS].map((email) => ({ message: JSON.stringify({ email }), created_at: '2026-12-01T00:00:00' })))
    if (p.get('role') === 'eq.crm_intake_drop') return json([{ message: JSON.stringify({ reason: 'spam', email: 'seller@vendor.test' }) }])
    return json([])
  }
  if (table === 'leads') {
    const want = (p.get('email') ?? '').replace(/^ilike\./, '').replace(/\\(.)/g, '$1').toLowerCase()
    return json(leadsTable.filter((l) => l.email.toLowerCase() === want).map((l) => ({ id: l.id })))
  }
  return json([])
}) as typeof fetch

// ── the stubbed mailbox ──────────────────────────────────────────────────────
type ConvoMsg = import('../lib/convoleadcore.ts').ConvoMsg
type HeaderMsg = import('../lib/convoleadcore.ts').HeaderMsg
const NOW = new Date('2026-12-24T00:30:00Z')   // 05:30 PKT
const at = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString()
const PITCH_BODY = 'We are a packaging manufacturer in China with 20 years experience, factory direct price.'
const SPAM_WORDING = isLikelySpamQuote(PITCH_BODY, null)
type T = { id: string; customer: string; from: string; subject: string; headers?: Record<string, string>; msgs: ConvoMsg[]; sent: boolean }
const cm = (o: Partial<ConvoMsg>): ConvoMsg => ({ gmailId: Math.random().toString(36).slice(2), threadId: '', messageId: '', inReplyTo: null, sent: false, from: '', fromName: '', to: `info@${PK_DOMAIN}`, cc: '', subject: '', at: at(20), bulk: false, body: 'Hi, we need 500 mailer boxes with our logo.', files: [], ...o })
const thread = (id: string, from: string, subject: string, opts: { startedByUs?: boolean; answered?: boolean; body?: string; headers?: Record<string, string> } = {}): T => {
  const msgs: ConvoMsg[] = []
  if (opts.startedByUs) msgs.push(cm({ threadId: id, sent: true, from: AGENT, subject, at: at(30) }))
  msgs.push(cm({ threadId: id, from, fromName: 'Customer', subject, at: at(20), body: opts.body ?? 'Hi, we need 500 mailer boxes with our logo.' }))
  if (opts.answered !== false) msgs.push(cm({ threadId: id, sent: true, from: AGENT, subject: `Re: ${subject}`, at: at(10), body: 'Thanks, here is what we need from you.' }))
  return { id, customer: from, from, subject, headers: opts.headers, msgs, sent: opts.answered !== false || !!opts.startedByUs }
}
const THREADS: T[] = [
  thread('t-jane', 'Jane <jane@buyer.test>', 'Mailer boxes'),
  thread('t-pitchbody', 'Mo <mo@maker.test>', 'Hello', { body: PITCH_BODY }),
  thread('t-news', 'hello@brand.test', 'Weekly deals', { headers: { 'list-unsubscribe': '<mailto:x>' } }),
  thread('t-vendor', 'seller@vendor.test', 'Quote'),
  thread('t-mate', COLLEAGUE, 'Lunch'),
  thread('t-bob', 'bob@known.test', 'Re order'),
  thread('t-ours', 'zed@prospect.test', 'Our offer', { startedByUs: true }),
  thread('t-noans', 'amy@buyer2.test', 'Cups', { answered: false }),
  thread('t-seo', 'ed@agency.test', 'Guest post for your blog'),
]
const mailCalls: string[] = []
const mail = {
  canRead: async (mb: string) => { mailCalls.push(`canRead ${mb}`); return true },
  ids: async (mb: string, side: 'sent' | 'received') => {
    mailCalls.push(`ids ${mb} ${side}`)
    if (mb !== AGENT) return []
    return THREADS.flatMap((t) => t.msgs.filter((m) => (side === 'sent' ? m.sent : !m.sent)).map((m) => ({ id: m.gmailId, threadId: t.id })))
  },
  headers: async (mb: string, id: string): Promise<HeaderMsg | null> => {
    mailCalls.push(`headers ${mb}`)
    for (const t of THREADS) for (const m of t.msgs) if (m.gmailId === id) return { id, threadId: t.id, at: m.at, labelIds: ['INBOX'], headers: { from: m.from, to: m.to, subject: m.subject, ...(t.headers ?? {}) } }
    return null
  },
  thread: async (mb: string, id: string) => { mailCalls.push(`thread ${mb} ${id}`); return THREADS.find((t) => t.id === id)?.msgs ?? [] },
}

const { runConvoLeads } = await import('../lib/convolead.ts')
let n = 0
const ok = (c: unknown, what: string) => { assert.ok(c, what); n++ }
const eq = <X,>(a: X, b: X, what: string) => { assert.deepEqual(a, b, what); n++ }
const writes = () => reqs.filter((r) => r.method !== 'GET' && r.method !== 'HEAD')

// Outside the quiet hour: nothing at all is read from any mailbox.
reqs.length = 0; mailCalls.length = 0
let r = await runConvoLeads('http://x', { mail, model: false, now: new Date('2026-12-24T09:00:00Z') })
ok(/quiet hour/.test(r.skipped ?? ''), 'outside 04:00-07:00 PKT it does nothing')
eq(mailCalls.length + writes().length, 0, 'not one mailbox read or write')

// Dry run: everything but the writes.
reqs.length = 0; mailCalls.length = 0
r = await runConvoLeads('http://x', { mail, model: false, dryRun: true, now: NOW })
eq(writes().length, 0, 'dry run: no write of any kind')
const would = r.items.filter((i) => i.action === 'create').map((i) => i.customer).sort()
ok(SPAM_WORDING, 'the fixture really reads like a pitch'); eq(would, ['jane@buyer.test', 'mo@maker.test'], 'would make: the customer, and the unsure one (kept per never-drop)')
eq(r.items.find((i) => i.customer === 'mo@maker.test')?.possibleSpam, SPAM_WORDING, 'the wording filter makes it "Possible spam"')
ok(!mailCalls.some((c) => c.includes(SPORTS)), 'the sports member is never read')
ok(!mailCalls.some((c) => c.includes(ADMIN)), 'admins are never read')
eq(r.notEligible.map((x) => x.why), ['admin'], 'reported as not eligible')
const a = r.agents[0]
ok(a.excluded.newsletter_or_bulk === 1 && a.excluded.known_vendor === 1 && a.excluded.colleague_or_own === 1 && a.excluded.pitch_subject === 1, `newsletter / known vendor / colleague / pitch dropped on headers: ${JSON.stringify(a.excluded)}`)
eq(a.excluded.not_two_way, 1, 'a thread the agent never wrote in is never even header-read')
ok(a.skipped.has_lead === 1 && a.skipped.started_by_us === 1, `already a lead / thread we started: skipped ${JSON.stringify(a.skipped)}`)
const fullReads = mailCalls.filter((c) => c.startsWith('thread ')).map((c) => c.split(' ')[2]).sort()
eq(fullReads, ['t-jane', 't-ours', 't-pitchbody'], 'bodies are read ONLY for the candidates that passed every header filter')

// The real run: rows first, the lead last, the run ledger.
reqs.length = 0; mailCalls.length = 0
r = await runConvoLeads('http://x', { mail, model: false, force: true, now: NOW })
eq(r.created, 2, 'two leads made')
const w = writes()
const leadPosts = w.map((x, i) => [x, i] as const).filter(([x]) => x.path === '/rest/v1/leads')
eq(leadPosts.length, 2, 'two lead rows')
for (const [lp, i] of leadPosts) {
  const lead = JSON.parse(lp.body)[0]
  ok(lead.message.startsWith('[Custom Quote] Started in Gmail: '), 'tagged, so Billing leaves it out')
  const rowsBefore = w.slice(0, i).filter((x) => x.path === '/rest/v1/chat_logs').map((x) => JSON.parse(x.body)).flat().filter((x: { session_id: string }) => x.session_id === `quote-${lead.id}`)
  const roles = rowsBefore.map((x: { role: string }) => x.role)
  ok(roles.includes('assignment') && roles.includes('crm_email') && roles.includes('crm_email_in') && roles.includes('crm_note'), `owner, both sides of the mail and a note are written BEFORE the lead (${roles.join(',')})`)
  eq(rowsBefore.find((x: { role: string }) => x.role === 'assignment')?.message, AGENT, 'owned by the agent who was emailing them')
  ok(rowsBefore.filter((x: { role: string }) => x.role === 'crm_email').every((x: { message: string }) => JSON.parse(x.message).imported === true && JSON.parse(x.message).sentBy === AGENT), 'the agent sends are recorded as sent from Gmail, so the sweep follows the thread')
}
const spamRows = w.filter((x) => x.path === '/rest/v1/chat_logs').map((x) => JSON.parse(x.body)).flat().filter((x: { role: string }) => x.role === 'crm_spam_check')
eq(spamRows.length, SPAM_WORDING ? 1 : 0, 'the unsure one carries a Possible spam ledger row')
const ledger = w.filter((x) => x.path === '/rest/v1/chat_logs').map((x) => JSON.parse(x.body)).flat().filter((x: { role: string }) => x.role === 'crm_convo_lead_run')
eq(ledger.length, 1, 'one run ledger row')
ok(reqs.every((x) => x.path.startsWith('/rest/v1/')), 'nothing but the database was called (no email, no push)')

// The next run the same morning: they now have leads, nothing is made twice.
reqs.length = 0; mailCalls.length = 0
r = await runConvoLeads('http://x', { mail, model: false, force: true, now: NOW })
eq(r.created, 0, 'a second run makes nothing (they are leads now)')

console.log(`gmail-started leads (run): ${n} checks passed`)
