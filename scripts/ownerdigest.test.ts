// The owner's evening email: run with `npm run test:ownerdigest`.
import assert from 'node:assert/strict'
import { buildDigest, unpaidOver48h, type DigestItem } from '../lib/ownerdigestcore'

const now = new Date('2026-12-18T15:05:00Z')
const it = (id: string, owner: string | null, extra: Partial<DigestItem> = {}): DigestItem => ({ id, name: `Cust ${id}`, siteName: 'Site', owner, ownerName: owner ? `Agent ${owner}` : 'Unassigned', ...extra })
const ago = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString()

// 48 h boundary for unpaid invoices
const inv = [it('a', 'samir', { invoice: { label: 'Invoice 1', amount: 100, sentAt: ago(47.9) } }), it('b', 'samir', { invoice: { label: 'Invoice 2', amount: 200, sentAt: ago(48) } }), it('c', null, { invoice: null })]
assert.deepEqual(unpaidOver48h(inv, now).map((x) => x.id), ['b'])

const d = buildDigest({
  desk: 'ZeeDesk', base: 'https://app.zeedesk.dev', now,
  waiting: [it('w1', null, { hours: 3 }), it('w2', 'nathan', { hours: 30 })],
  noHuman: [it('w1', null, { hours: 3 }), it('n2', null, { hours: 5 })],
  drafts: [it('d1', 'nathan', { draftAt: ago(25) })],
  hot: [it('h1', 'nathan', { quote: 1200 })],
  invoices: inv,
})
// unassigned counts each lead once even when it is in two lists
assert.equal(d.counts.unassigned, 2)
assert.equal(d.counts.waiting, 2)
assert.equal(d.counts.unpaid48, 1)
assert.match(d.subject, /^ZeeDesk evening: 2 unassigned, 2 waiting for a reply, 1 drafts unsent, 1 can close, 1 unpaid 48h\+$/)
assert.ok(d.text.includes('https://app.zeedesk.dev/leads/w2'))
assert.ok(d.text.includes('Agent nathan: 1'))
assert.ok(!/ZeeOps/.test(d.text + d.html), 'a ZeeDesk email never names the other desk')
assert.ok(d.html.includes('&lt;') === false)
// HTML escaping
const x = buildDigest({ desk: 'ZeeOps Packaging', base: 'https://chat.zeeops.dev', now, waiting: [it('<x>', null, { name: '<script>', hours: 1 })], noHuman: [], drafts: [], hot: [], invoices: [] })
assert.ok(!x.html.includes('<script>') && x.html.includes('&lt;script&gt;'))
// all clear
const z = buildDigest({ desk: 'ZeeDesk', base: 'b', now, waiting: [], noHuman: [], drafts: [], hot: [], invoices: [] })
assert.match(z.subject, /all clear$/)
console.log('ownerdigest: all passed')
