// Two people working one customer: the alert's gate, wording and note
// (lib/dupworkcore.ts), and the run itself (lib/dupwork.ts) against a stubbed
// database: every request is intercepted, nothing reaches a real service.
// Run: npm run test:dupwork
import assert from 'node:assert/strict'

// ── a fake database: set BEFORE the client is first created ────────────────────
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test.invalid'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'
delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY
delete process.env.GOOGLE_OAUTH_CLIENT_ID; delete process.env.GOOGLE_OAUTH_CLIENT_SECRET
type Req = { method: string; url: string; body: string }
const reqs: Req[] = []
let ledger: string[] = []
let notes: string[] = []
const MEMBERS = [{ id: 'u1', email: 'owner@ops.test', role: 'standard' }, { id: 'u2', email: 'sender@ops.test', role: 'standard' }]
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const body = typeof init?.body === 'string' ? init.body : ''
  reqs.push({ method, url, body })
  const u = new URL(url)
  if (u.host !== 'db.test.invalid') throw new Error(`request left the test: ${url}`)
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } })
  if (u.pathname.startsWith('/auth/v1/admin/users/')) return json({ id: u.pathname.split('/').pop(), user_metadata: {} })
  const table = u.pathname.replace('/rest/v1/', '')
  if (method === 'POST' && table === 'chat_logs') {
    const rows = JSON.parse(body)
    for (const r of Array.isArray(rows) ? rows : [rows]) {
      if (r.role === 'crm_dup_work') ledger.push(r.message)
      if (r.role === 'crm_note') notes.push(JSON.stringify({ message: r.message }))
    }
    return new Response(null, { status: 201 })
  }
  if (method === 'GET' && table === 'chat_logs') {
    if (u.searchParams.get('role') === 'eq.crm_dup_work') return json(ledger.map((m) => ({ message: m })))
    if (u.searchParams.get('role') === 'eq.crm_note') return json(notes.map((n) => JSON.parse(n)))
    return json([])
  }
  if (method === 'GET' && table === 'members') {
    const like = (u.searchParams.get('email') ?? '').replace(/^ilike\./, '')
    return json(like ? MEMBERS.filter((m) => m.email === like) : MEMBERS)
  }
  if (method === 'GET' && table === 'leads') return json({ name: 'Test Customer' })
  return json([])
}) as typeof fetch

const { alreadyRaised, dupDay, dupNotices, dupSkip, parseDupRow, dupNote, dupSenderInNote, DUP_ROLE, DUP_SESSION } = await import('../lib/dupworkcore.ts')
const { CRM_ROLES } = await import('../lib/crm.ts')
const { isControlRole } = await import('../lib/controlroles.ts')
const { raiseDupWork } = await import('../lib/dupwork.ts')
const { PACKAGING_SITES, SPORTS_SITES, ZEEDESK_SITES } = await import('../lib/workspaces.ts')
type Row = import('../lib/dupworkcore.ts').DupWorkRow

let n = 0
const ok = (cond: unknown, what: string) => { assert.ok(cond, what); n++ }
const eq = <T,>(a: T, b: T, what: string) => { assert.deepEqual(a, b, what); n++ }

ok((CRM_ROLES as readonly string[]).includes(DUP_ROLE) && isControlRole(DUP_ROLE), 'the ledger role is a control role')
ok(DUP_SESSION.startsWith('zeeops-'), 'the ledger session is reserved')

const T = Date.parse('2026-12-18T12:15:00Z')
const row = (o: Partial<Row> = {}): Row => ({ lead: 'quote-c06d', siteId: 'site-uk', sender: 'sender@ops.test', owner: 'owner@ops.test', at: new Date(T).toISOString(), day: dupDay(T), ...o })

// ── the working day (Asia/Karachi) ───────────────────────────────────────────
eq(dupDay(T), '2026-12-18', '17:15 in Karachi is the 18th')
eq(dupDay(Date.parse('2026-12-18T19:30:00Z')), '2026-12-19', '00:30 in Karachi is already the 19th')

// ── once per sender, per lead, per day ───────────────────────────────────────
const base = { owner: 'owner@ops.test', sender: 'sender@ops.test', lead: 'quote-c06d', day: dupDay(T) }
eq(dupSkip({ ...base, rows: [] }), null, 'first time today: raise it')
ok(/already raised/.test(dupSkip({ ...base, rows: [row()] }) ?? ''), 'a second thread the same day is silent')
ok(/already raised/.test(dupSkip({ ...base, sender: 'Sender@Ops.test', rows: [row()] }) ?? ''), 'the same sender, whatever the case')
eq(dupSkip({ ...base, rows: [row({ sender: 'third@ops.test' })] }), null, 'another sender on the same lead is a new alert')
eq(dupSkip({ ...base, rows: [row({ lead: 'quote-36fe' })] }), null, 'the same sender on another lead is a new alert')
eq(dupSkip({ ...base, day: '2026-12-19', rows: [row()] }), null, 'the next day it may be raised again')
ok(alreadyRaised([row(), row(), row()], 'quote-c06d', base.sender, base.day), 'many rows, still one answer')
ok(/no owner/.test(dupSkip({ ...base, owner: null, rows: [] }) ?? ''), 'nobody owns it: nobody to tell')
ok(/owns the lead/.test(dupSkip({ ...base, sender: 'OWNER@ops.test', rows: [] }) ?? ''), 'the owner writing to their own customer is not duplicate work')
ok(/no sender/.test(dupSkip({ ...base, sender: '', rows: [] }) ?? ''), 'no sender')
let rows: Row[] = [], raised = 0
for (let i = 0; i < 50; i++) if (!dupSkip({ ...base, rows })) { raised++; rows = [...rows, row()] }
eq(raised, 1, 'fifty finds, one alert')
eq(parseDupRow(JSON.stringify(row()))?.sender, 'sender@ops.test', 'a ledger row reads back')
eq(parseDupRow('{"lead":"x"}'), null, 'a row with no sender or owner is not one')
eq(parseDupRow('not json'), null, 'not a row')

// ── what the two people are told ─────────────────────────────────────────────
const msg = dupNotices({ lead: 'quote-c06d', owner: 'Owner@ops.test', sender: 'sender@ops.test', ownerName: 'Olivia', senderName: 'Sam', customer: 'Test Customer', desk: 'ZeeOps' })
eq(msg.owner.to, 'owner@ops.test', 'the owner is told')
eq(msg.owner.title, 'Sam emailed your customer Test Customer from Gmail', "the owner's alert")
eq(msg.owner.url, '/leads/quote-c06d', 'with a link to the lead')
eq(msg.sender.to, 'sender@ops.test', 'the sender is told')
eq(msg.sender.body, "Test Customer is Olivia's lead in ZeeOps. Please hand over what you sent and continue through Olivia.", "the sender's notice")
const blank = dupNotices({ lead: 'x', owner: 'o@a.com', sender: 's@a.com', ownerName: 'O', senderName: 'S', customer: ' ', desk: 'ZeeDesk' })
eq(blank.owner.title, 'S emailed your customer from Gmail', 'no name on file: still a sentence')
eq(blank.sender.title, "This customer is O's lead in ZeeDesk", 'and for the sender, with the desk name')
eq(dupSenderInNote(dupNote('owner@ops.test', 'Sender@ops.test')), 'sender@ops.test', 'the note names who wrote from Gmail')
eq(dupSenderInNote('Called the customer'), null, 'an ordinary note names nobody')

// ── the run, against the stubbed database ────────────────────────────────────
const pk = PACKAGING_SITES[0], sp = SPORTS_SITES[0], zd = ZEEDESK_SITES[0]
const inserts = () => reqs.filter((r) => r.method !== 'GET')

// A dry run checks everything and writes nothing.
reqs.length = 0
let out = await raiseDupWork({ lead: 'quote-c06d', siteId: pk, owner: 'owner@ops.test', sender: 'sender@ops.test', customer: 'cust@example.test', now: T, dryRun: true })
eq(out.raised, true, 'dry run: it would raise')
eq(inserts().length, 0, 'dry run: no write of any kind')

// Sports is never touched: not even a read.
reqs.length = 0
out = await raiseDupWork({ lead: 'quote-s1', siteId: sp, owner: 'owner@ops.test', sender: 'sender@ops.test', customer: 'c@x.test', now: T })
eq(out.raised, false, 'sports: no alert')
eq(reqs.length, 0, 'sports: no request at all')

// A shared mailbox (not a member) is never a sender.
reqs.length = 0
out = await raiseDupWork({ lead: 'quote-c06d', siteId: pk, owner: 'owner@ops.test', sender: 'shared@ops.test', customer: 'c@x.test', now: T })
eq(out.raised, false, 'a non-member sender raises nothing')
eq(inserts().length, 0, 'and writes nothing')

// The real thing: ledger first, a note on the lead, both people told (each alert is kept for their bell).
reqs.length = 0
out = await raiseDupWork({ lead: 'quote-c06d', siteId: pk, owner: 'owner@ops.test', sender: 'sender@ops.test', customer: 'cust@example.test', now: T })
eq(out.raised, true, 'raised')
eq(out.note, true, 'a note went on the lead')
const posted = inserts().map((r) => JSON.parse(r.body)).flat()
eq(posted.map((r: { role: string }) => r.role).sort(), ['crm_dup_work', 'crm_note', 'crm_notify', 'crm_notify'], 'ledger + note + one bell row per person, nothing else')
eq(inserts()[0] && JSON.parse(inserts()[0].body).role, 'crm_dup_work', 'the ledger row is written first (it is the gate)')
const bell = posted.filter((r: { role: string }) => r.role === 'crm_notify')
eq(bell.map((r: { session_id: string }) => r.session_id).sort(), ['zeeops-notify-packaging-owner@ops.test', 'zeeops-notify-packaging-sender@ops.test'], 'each to their own bell')
ok(bell.every((r: { site_id: string }) => r.site_id === 'zeeops-crm'), 'on the reserved site')
ok(reqs.every((r) => new URL(r.url).host === 'db.test.invalid'), 'no request left the stub (no email, no push service)')

// Again the same day: silent, no second note.
reqs.length = 0
out = await raiseDupWork({ lead: 'quote-c06d', siteId: pk, owner: 'owner@ops.test', sender: 'sender@ops.test', customer: 'c@x.test', now: T + 60_000 })
eq(out.raised, false, 'the same sender on the same lead the same day: silent')
eq(inserts().length, 0, 'and nothing written')

// The next day: alerted again, but the note on the lead is not repeated.
reqs.length = 0
out = await raiseDupWork({ lead: 'quote-c06d', siteId: pk, owner: 'owner@ops.test', sender: 'sender@ops.test', customer: 'c@x.test', now: T + 86_400_000 })
eq(out.raised, true, 'next day: raised again')
eq(out.note, false, 'the note is written once per colleague')

// ZeeDesk works the same way, under its own name.
reqs.length = 0
out = await raiseDupWork({ lead: 'quote-zd1', siteId: zd, owner: 'owner@ops.test', sender: 'sender@ops.test', customer: 'c@x.test', now: T })
ok(out.raised && inserts().some((r) => r.body.includes('zeeops-notify-zeedesk-owner@ops.test')), 'ZeeDesk: raised, to the ZeeDesk bell')
ok(inserts().some((r) => r.body.includes('lead in ZeeDesk')), 'worded for ZeeDesk')

console.log(`duplicate-work alert: ${n} checks passed`)
