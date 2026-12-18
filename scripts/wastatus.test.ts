// Meta WhatsApp delivery reports: only a report that moves a message forward is
// stored (duplicates and out-of-order reports were piling up 2–4 rows a message).
// Run: npm run test:wastatus
import assert from 'node:assert/strict'
import { shouldRecordWaStatus as rec } from '../lib/wastatusrank.ts'

assert.equal(rec('sent', 'delivered'), true)
assert.equal(rec('delivered', 'read'), true)
assert.equal(rec('sent', 'read'), true)
assert.equal(rec('delivered', 'delivered'), false, 'Meta sends delivered twice')
assert.equal(rec('read', 'delivered'), false, 'a late delivered must not pull Read back')
assert.equal(rec('read', 'read'), false)
assert.equal(rec('sent', 'failed'), true)
assert.equal(rec('delivered', 'failed'), true, 'a failure is always news')
assert.equal(rec('failed', 'failed'), false)
assert.equal(rec('failed', 'delivered'), false)
assert.equal(rec(undefined, 'delivered'), true)
assert.equal(rec('sent', 'weird'), false)
console.log('wastatus ok')
