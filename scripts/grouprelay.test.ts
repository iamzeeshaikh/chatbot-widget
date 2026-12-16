// A stranger's email relayed by our own info@ Google Group is not a mailing.
// Stephen Plume (15 Dec 2026) Bcc'd info@ordercardboardboxes.co.uk; the group
// relayed it with list headers and the intake dropped it as bulk.
// Run: npm run test:grouprelay
import assert from 'node:assert/strict'
import { isOwnGroupRelay, senderDisplayName } from '../lib/grouprelay.ts'

assert.equal(isOwnGroupRelay('<info-all.zeecustomboxes.com>'), true)
assert.equal(isOwnGroupRelay('Info All Brands <info-all.zeecustomboxes.com>'), true)
assert.equal(isOwnGroupRelay('<sales.ordercardboardboxes.co.uk>'), true)
assert.equal(isOwnGroupRelay('<newsletter.mailchimp.com>'), false)
assert.equal(isOwnGroupRelay('<info-all.zeecustomboxes.com.evil.io>'), false)
assert.equal(isOwnGroupRelay(''), false)
assert.equal(isOwnGroupRelay(undefined), false)

assert.equal(senderDisplayName(`"'Stephen Plume' via Info All Brands" <info-all@zeecustomboxes.com>`, 'Stephen Plume <stephen.plume@icloud.com>'), 'Stephen Plume')
assert.equal(senderDisplayName(`"'Stephen Plume' via Info All Brands" <info-all@zeecustomboxes.com>`, ''), 'Stephen Plume')
assert.equal(senderDisplayName('Tom Mundy <tom@ctsuk.ltd>', ''), 'Tom Mundy')
assert.equal(senderDisplayName('phpashishbhatiya via Info All Brands <info-all@zeecustomboxes.com>', '<phpashishbhatiya@aol.com>'), 'phpashishbhatiya')
assert.equal(senderDisplayName('jordankir93@gmail.com', ''), '')
console.log('grouprelay: all assertions passed')
