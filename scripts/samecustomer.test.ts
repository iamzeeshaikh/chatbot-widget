// npm run test:samecustomer — same customer + same site within 30 days = one lead (lib/samecustomercore.ts).
import assert from 'node:assert/strict'
import { sameCustomerTarget, customerKey, SAME_CUSTOMER_DAYS, CLOSED_STAGES, type PriorLead } from '../lib/samecustomercore.ts'

const p = (o: Partial<PriorLead>): PriorLead => ({ id: '1', siteId: 'thetinboxes', email: 'Ann@Shop.com', at: '2026-12-10T10:00:00Z', source: 'quote', notALead: false, stage: 'new', ...o })
const at = '2026-12-18T10:00:00Z'

assert.equal(SAME_CUSTOMER_DAYS, 30)
assert.equal(customerKey(' Ann@Shop.com , b@x.com'), 'ann@shop.com')
assert.equal(customerKey('no address'), '')
// Same site, same address (any case), 8 days earlier: joins.
assert.equal(sameCustomerTarget('thetinboxes', 'ann@shop.com', at, [p({})])?.id, '1')
// Never across sites.
assert.equal(sameCustomerTarget('insertshub', 'ann@shop.com', at, [p({})]), null)
// Another address: a new lead.
assert.equal(sameCustomerTarget('thetinboxes', 'bob@shop.com', at, [p({})]), null)
// No address: a new lead.
assert.equal(sameCustomerTarget('thetinboxes', '', at, [p({})]), null)
// Older than 30 days: a new lead.
assert.equal(sameCustomerTarget('thetinboxes', 'ann@shop.com', at, [p({ at: '2026-11-17T09:00:00Z' })]), null)
assert.equal(sameCustomerTarget('thetinboxes', 'ann@shop.com', at, [p({ at: '2026-11-18T11:00:00Z' })])?.id, '1')
// Not a lead, closed, a checkout order, a chat or a call: never the lead a form joins.
assert.equal(sameCustomerTarget('thetinboxes', 'ann@shop.com', at, [p({ notALead: true })]), null)
for (const stage of CLOSED_STAGES) assert.equal(sameCustomerTarget('thetinboxes', 'ann@shop.com', at, [p({ stage })]), null, stage)
for (const source of ['checkout', 'chat', 'call', 'whatsapp', 'reorder']) assert.equal(sameCustomerTarget('thetinboxes', 'ann@shop.com', at, [p({ source })]), null, source)
// Working stages still join.
for (const stage of ['contacted', 'quote_sent', 'follow_up', 'pending_design', 'on_hold']) assert.equal(sameCustomerTarget('thetinboxes', 'ann@shop.com', at, [p({ stage })])?.id, '1', stage)
// The newest open lead wins; a closed newer one is passed over.
const many = [p({ id: 'a', at: '2026-12-01T00:00:00Z' }), p({ id: 'b', at: '2026-12-05T00:00:00Z' }), p({ id: 'c', at: '2026-12-15T00:00:00Z', stage: 'won' })]
assert.equal(sameCustomerTarget('thetinboxes', 'ann@shop.com', at, many)?.id, 'b')
// A record from the future (beyond clock skew) is not "earlier".
assert.equal(sameCustomerTarget('thetinboxes', 'ann@shop.com', at, [p({ at: '2026-12-18T11:00:00Z' })]), null)
console.log('samecustomer: all checks passed')
