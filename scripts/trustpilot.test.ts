// Trustpilot asks — the claimed-domain map, the widget line's config, and who
// gets the after-delivery email, against the real modules with a fixed clock.
// Run: npm run test:trustpilot
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  TRUSTPILOT_DOMAINS, claimedDomain, trustpilotDomainForSite, trustpilotUrlForSite, trustpilotEvaluateUrl, NO_REVIEW_ASK_RULE,
} from '../lib/trustpilot'
import { SITE_DOMAINS } from '../lib/sitedomains'
import {
  foldSaleHistory, foldMarkers, reviewAskDecision, buildReviewAskEmail, firstAddress, firstNameOf, addDays, daysBetween,
  REVIEW_ASK_RULES, type ReviewAskMarker, type AskContext, type SaleTimeline,
} from '../lib/reviewaskcore'
import type { Sale } from '../lib/salescore'

// ── domain map ──────────────────────────────────────────────────────────────
assert.equal(TRUSTPILOT_DOMAINS.length, 37, 'the owner listed 38 claimed domains; zeecustomboxes.com is WizPack-only')
assert.equal(new Set(TRUSTPILOT_DOMAINS).size, TRUSTPILOT_DOMAINS.length, 'no duplicates')
assert.equal(claimedDomain('thecoffeesleeves.com'), null, 'NEVER thecoffeesleeves.com')
assert.equal(trustpilotDomainForSite('thecoffeesleeves'), null)
assert.equal(trustpilotUrlForSite('thecoffeesleeves'), null)
assert.equal(claimedDomain('WWW.ZeePack.co'), 'zeepack.co', 'case and www do not matter')
assert.equal(claimedDomain('thepapercups.co.uk'), null, 'a twin is not its sibling')
assert.equal(trustpilotDomainForSite('thepapercupsuk'), null)
assert.equal(trustpilotDomainForSite('thepapercups'), 'thepapercups.com')
assert.equal(trustpilotDomainForSite('thewaxpapers'), 'thewaxpapers.co')
assert.equal(trustpilotDomainForSite('zeecustomboxes'), null, 'WizPack-only brand')
assert.equal(trustpilotDomainForSite('lipboxes'), null, 'unclaimed site → nothing')
assert.equal(trustpilotDomainForSite('thetubepackaging'), null)
assert.equal(trustpilotDomainForSite('thelashboxes'), null, 'ZeeDesk sites are not on the list')
assert.equal(trustpilotDomainForSite('nonexistent'), null)
assert.equal(trustpilotDomainForSite(null), null)
// Sports: the five listed get it, the rest do not.
for (const id of ['californiasoccer', 'floridabasketball', 'baseballjerseys', 'volleyballuniforms', 'zeesportswear']) {
  assert.ok(trustpilotDomainForSite(id), `${id} is a claimed sports site`)
}
for (const id of ['texasfootball', 'thehockeyuniforms', 'californiabaseball', 'thefootballuniforms']) {
  assert.equal(trustpilotDomainForSite(id), null, `${id} is not claimed`)
}
assert.equal(trustpilotUrlForSite('packmio'), 'https://www.trustpilot.com/evaluate/packmio.com')
assert.equal(trustpilotEvaluateUrl('zeepack.co'), 'https://www.trustpilot.com/evaluate/zeepack.co')
// Every site id that maps to a claimed domain gets exactly that domain.
const mapped = Object.entries(SITE_DOMAINS).filter(([id]) => trustpilotDomainForSite(id))
assert.equal(mapped.length, 29, 'claimed domains with a site in this app')
for (const [id, d] of mapped) assert.equal(trustpilotDomainForSite(id), d)
// The claimed domains the app has no site for (WizPack-only sites) — known, not an error.
const appDomains = new Set(Object.values(SITE_DOMAINS))
assert.deepEqual(TRUSTPILOT_DOMAINS.filter((d) => !appDomains.has(d)).sort(), [
  'conesleeves.co.uk', 'conesleeves.com', 'soapsleeves.com', 'theconesleeves.com', 'thesoappackaging.com',
  'thewaxpapers.co.uk', 'zeecustomboxes.co.uk', 'zeecustomboxes.com.au',
])
assert.match(NO_REVIEW_ASK_RULE, /Never ask the customer for a review/)

// ── the widget line ─────────────────────────────────────────────────────────
const widget = readFileSync(new URL('../public/widget.js', import.meta.url), 'utf8')
const closingLib = readFileSync(new URL('../lib/closing.ts', import.meta.url), 'utf8')
const libWords = [...closingLib.slice(closingLib.indexOf('new Set(['), closingLib.indexOf('])')).matchAll(/'([a-z]+)'/g)].map((m) => m[1]).sort()
const wStart = widget.indexOf('var TP_CLOSING_WORDS')
const widgetWords = [...widget.slice(wStart, widget.indexOf(".split(' ')", wStart)).matchAll(/'([^']*)'/g)].map((m) => m[1]).join('').split(' ').filter(Boolean).sort()
assert.deepEqual(widgetWords, libWords, 'widget closing words match lib/closing.ts')
assert.ok(widget.includes("'How was your chat with us? '") && widget.includes("'Tell others on Trustpilot'"))
assert.ok(!/good review|5 stars|five stars/i.test(widget), 'no review-quality wording in the widget')

// ── email eligibility ───────────────────────────────────────────────────────
const sale = (o: Partial<Sale>): Sale => ({
  id: 's1', stream: 'pk_direct', workspace: 'packaging', reference: 'R1', customer: 'jane doe', company: '', email: 'Jane@Example.com',
  phone: '', country: 'US', orderDate: '2026-11-01', product: '', size: '', material: '', printing: '', quantity: '', currency: 'USD',
  orderAmount: 100, payments: [], costs: [], statusOverride: null, production: 'delivered', salesPerson: '', source: '', counterparty: '',
  leadId: 'quote-1', notes: '', createdAt: '2026-11-01T00:00:00Z', createdBy: 'x', updatedAt: '2026-11-01T00:00:00Z', ...o,
} as Sale)

// History fold: first delivered / shipped snapshot wins; shippedAt field wins when earlier.
const tl = foldSaleHistory([
  { sale: sale({ production: 'in_production' }), at: '2026-11-20T05:00:00' },
  { sale: sale({ production: 'shipped' }), at: '2026-11-25T05:00:00' },
  { sale: sale({ production: 'delivered' }), at: '2026-12-10T05:00:00' },
  { sale: sale({ production: 'delivered', notes: 'later edit' }), at: '2026-12-15T05:00:00' },
  { sale: sale({ id: 's2', production: 'shipped', shippedAt: '2026-11-22' }), at: '2026-11-24T05:00:00' },
])
assert.deepEqual([tl.get('s1')!.shippedDay, tl.get('s1')!.deliveredDay, tl.get('s1')!.sale.notes], ['2026-11-25', '2026-12-10', 'later edit'])
assert.deepEqual([tl.get('s2')!.shippedDay, tl.get('s2')!.deliveredDay], ['2026-11-22', null])
// Naive UTC late in the evening is the next Karachi day.
assert.equal(foldSaleHistory([{ sale: sale({ production: 'delivered' }), at: '2026-12-10T21:00:00' }]).get('s1')!.deliveredDay, '2026-12-11')

const ctx = (o: Partial<AskContext> = {}): AskContext => ({
  today: '2026-12-25', workspace: 'packaging', siteId: 'thepapercups', siteWorkspace: 'packaging', siteDomain: 'thepapercups.com',
  history: foldMarkers([]), unsubscribed: new Set(), ...o,
})
const T = (o: Partial<Sale>, shippedDay: string | null, deliveredDay: string | null): SaleTimeline => ({ sale: sale(o), shippedDay, deliveredDay })

// Delivered: due 4 days after.
let d = reviewAskDecision(T({}, '2026-12-01', '2026-12-21'), ctx())
assert.deepEqual(d, { ok: true, to: 'jane@example.com', domain: 'thepapercups.com', basis: 'delivered', refDay: '2026-12-21', dueDay: '2026-12-25' })
d = reviewAskDecision(T({}, '2026-12-01', '2026-12-22'), ctx())
assert.deepEqual(d, { ok: false, why: 'not due yet', dueDay: '2026-12-26' })
// Shipped and never marked delivered: due 10 days after shipping.
d = reviewAskDecision(T({ production: 'shipped' }, '2026-12-15', null), ctx())
assert.ok(d.ok && d.basis === 'shipped' && d.dueDay === '2026-12-25')
assert.equal(reviewAskDecision(T({ production: 'shipped' }, '2026-12-16', null), ctx()).ok, false)
// Too late: more than 45 days past due.
assert.equal(REVIEW_ASK_RULES.lateDays, 45)
assert.ok(reviewAskDecision(T({}, null, addDays('2026-12-25', -(4 + 45))), ctx()).ok, 'exactly 45 days late still goes')
assert.equal((reviewAskDecision(T({}, null, addDays('2026-12-25', -(4 + 46))), ctx()) as { why: string }).why, 'too long since delivery')
// Not shipped, sample, cancelled, refunded, partner, deleted.
assert.match((reviewAskDecision(T({ production: 'in_production' }, null, null), ctx()) as { why: string }).why, /not shipped yet/)
assert.match((reviewAskDecision(T({ production: 'sample_sent' }, null, null), ctx()) as { why: string }).why, /not shipped yet/)
assert.equal((reviewAskDecision(T({ statusOverride: 'refunded' }, null, '2026-12-21'), ctx()) as { why: string }).why, 'order refunded')
assert.equal((reviewAskDecision(T({ stream: 'pk_partner' }, null, '2026-12-21'), ctx()) as { why: string }).why, 'not a direct packaging sale')
assert.equal((reviewAskDecision(T({ stream: 'sp_direct', workspace: 'sports' }, null, '2026-12-21'), ctx({ workspace: 'sports' })) as { why: string }).why, 'not a direct packaging sale', 'sports never')
assert.equal((reviewAskDecision(T({ deleted: true }, null, '2026-12-21'), ctx()) as { why: string }).why, 'deleted')
assert.equal((reviewAskDecision(T({ production: 'delivered' }, null, null), ctx()) as { why: string }).why, 'delivered with no date')
// ZeeDesk ledger works the same; a site of another desk does not.
const zd = reviewAskDecision(T({ stream: 'zd_direct', workspace: 'zeedesk' }, null, '2026-12-21'), ctx({ workspace: 'zeedesk', siteWorkspace: 'zeedesk' }))
assert.ok(zd.ok)
assert.equal((reviewAskDecision(T({ stream: 'zd_direct', workspace: 'zeedesk' }, null, '2026-12-21'), ctx({ workspace: 'zeedesk' })) as { why: string }).why, 'website belongs to another desk')
// No address, no site, unclaimed or never-listed site, test order, unsubscribed.
assert.equal((reviewAskDecision(T({ email: '' }, null, '2026-12-21'), ctx()) as { why: string }).why, 'no customer email')
assert.equal((reviewAskDecision(T({ email: 'not an address' }, null, '2026-12-21'), ctx()) as { why: string }).why, 'no customer email')
assert.equal((reviewAskDecision(T({}, null, '2026-12-21'), ctx({ siteId: null, siteDomain: null })) as { why: string }).why, 'no website on the sale')
assert.equal((reviewAskDecision(T({}, null, '2026-12-21'), ctx({ siteId: 'lipboxes', siteDomain: 'lipboxes.com' })) as { why: string }).why, 'site has no Trustpilot profile')
assert.equal((reviewAskDecision(T({}, null, '2026-12-21'), ctx({ siteId: 'thecoffeesleeves', siteDomain: 'thecoffeesleeves.com' })) as { why: string }).why, 'site has no Trustpilot profile')
assert.equal((reviewAskDecision(T({ email: 'x@abc.joonix.net' }, null, '2026-12-21'), ctx()) as { why: string }).why, 'test order')
assert.equal((reviewAskDecision(T({}, null, '2026-12-21'), ctx({ unsubscribed: new Set(['jane@example.com']) })) as { why: string }).why, 'unsubscribed')
// Every customer alike: amount, payment state and country never matter.
for (const o of [{ orderAmount: 0 }, { orderAmount: 99999 }, { payments: [] }, { country: 'GB' }, { customer: '' }] as Partial<Sale>[]) {
  assert.ok(reviewAskDecision(T(o, null, '2026-12-21'), ctx()).ok, JSON.stringify(o))
}

// Never twice.
const mk = (o: Partial<ReviewAskMarker>): ReviewAskMarker => ({ saleId: 's1', workspace: 'packaging', leadId: 'quote-1', to: 'jane@example.com', domain: 'thepapercups.com', state: 'sent', at: '2026-12-20T05:00:00Z', ...o })
const why = (h: ReviewAskMarker[], o: Partial<Sale> = {}) => { const r = reviewAskDecision(T(o, null, '2026-12-21'), ctx({ history: foldMarkers(h) })); return r.ok ? 'ok' : r.why }
assert.equal(why([mk({ state: 'claimed' }), mk({})]), 'already asked')
assert.equal(why([mk({ state: 'claimed' })]), 'already asked', 'a claim with no outcome counts as sent')
assert.equal(why([mk({ state: 'claimed' }), mk({ state: 'failed' })]), 'ok', 'one clear failure may retry')
assert.equal(why([mk({ state: 'failed' }), mk({ state: 'failed' }), mk({ state: 'failed' })]), 'already asked', 'three failures: give up')
// Same address, another sale: not within 90 days.
assert.equal(why([mk({ saleId: 'other', at: '2026-12-01T05:00:00Z' })]), 'address asked recently on another order')
assert.equal(why([mk({ saleId: 'other', at: '2026-09-01T05:00:00Z' })]), 'ok', 'after 90 days a new order may be asked')
assert.equal(why([mk({ saleId: 'other', state: 'failed' })]), 'ok', 'a failed send to the address does not count')

// Helpers.
assert.equal(firstAddress('Jane <Jane.Doe@Mail.co.uk>; b@c.com'), 'jane.doe@mail.co.uk')
assert.equal(firstAddress('none'), null)
assert.equal(firstNameOf('jANE doe'), 'Jane')
assert.equal(firstNameOf('ACME Inc. Ltd'), 'Acme')
assert.equal(firstNameOf('123 Corp'), null)
assert.equal(firstNameOf(''), null)
assert.equal(daysBetween('2026-12-31', '2027-01-04'), 4)
assert.equal(addDays('2026-12-28', 4), '2027-01-01')

// ── the email ───────────────────────────────────────────────────────────────
const m = buildReviewAskEmail({ customer: 'jane doe', siteName: 'The Paper Cups', domain: 'thepapercups.com' })
assert.equal(m.subject, 'Your order from The Paper Cups')
assert.equal(m.url, 'https://www.trustpilot.com/evaluate/thepapercups.com')
assert.ok(m.text.startsWith('Hello Jane,\n'))
assert.ok(m.text.includes('arrived safely') && m.text.includes('How did we do?') && m.text.includes(m.url))
assert.ok(!/good review|positive|5[- ]star|five star|stars|discount|coupon|gift|reward|free/i.test(m.text + m.subject), 'neutral, no incentive')
assert.ok(!/\bAI\b|\bbot\b|assistant/i.test(m.text + m.subject), 'reads as the agent, never automated')
assert.ok(m.text.split(/\s+/).length < 80, 'short')
assert.ok(buildReviewAskEmail({ customer: '', siteName: '', domain: 'zeepack.co' }).text.startsWith('Hello,\n'))

console.log('trustpilot: all assertions passed')
