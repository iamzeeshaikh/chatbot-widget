// Incoming-call caller card: number formatting + country, masking, which lead
// leads, and the encrypted callCard token (ported from WizPack, 18 Dec 2026).
// Run: npm run test:callerid
import assert from 'node:assert/strict'
import { formatPhone, maskPhoneTail } from '../lib/phoneformat.ts'
import { pickPrimary } from '../lib/calleridcore.ts'

// Formatting + country
assert.deepEqual(formatPhone('+12134493746'), { display: '+1 (213) 449-3746', country: 'United States', e164: '+12134493746' })
assert.equal(formatPhone('+14165550123').country, 'Canada')
assert.equal(formatPhone('2134493746').display, '+1 (213) 449-3746')
assert.deepEqual(formatPhone('+447700900123'), { display: '+44 7700 900123', country: 'United Kingdom', e164: '+447700900123' })
assert.equal(formatPhone('+442071234567').display, '+44 20 7123 4567')
assert.equal(formatPhone('+61412345678').display, '+61 412 345 678')
assert.equal(formatPhone('+61412345678').country, 'Australia')
assert.equal(formatPhone('+923004567890').display, '+92 300 4567890')
assert.equal(formatPhone('+971501234567').country, 'United Arab Emirates')
assert.equal(formatPhone('00447700900123').display, '+44 7700 900123')
assert.equal(formatPhone('whatsapp:+447700900123').country, 'United Kingdom')
assert.equal(formatPhone('Anonymous').display, 'Anonymous')
assert.equal(formatPhone('07700 900123').display, '07700 900123') // national format: never guessed
assert.equal(formatPhone('').display, '')

// Masking for a contact-restricted member: last 3 digits only
assert.equal(maskPhoneTail('+447700900123'), '••• ••• 123')
assert.ok(!maskPhoneTail('+447700900123').includes('7700'))
assert.equal(maskPhoneTail('12'), '••••••')

// Which lead the popup leads with
const placeholder = { id: 'new-call', name: '', canOpen: true }
const named = { id: 'named', name: 'Brent Johnson', canOpen: true }
const namedHidden = { id: 'other-team', name: 'Claire', canOpen: false }
assert.equal(pickPrimary([placeholder, named])?.id, 'named')            // a nameless call lead never hides the real one
assert.equal(pickPrimary([namedHidden, named])?.id, 'named')            // one they can open first
assert.equal(pickPrimary([placeholder, namedHidden])?.id, 'other-team') // still shows the name, link hidden
assert.equal(pickPrimary([placeholder])?.id, 'new-call')
assert.equal(pickPrimary([]), null)

// Token: round trip, tamper, expiry (imported after AUTH_SECRET is set)
process.env.AUTH_SECRET = 'test-secret'
const { sealCallCard, openCallCard } = await import('../lib/callcard.ts')
const t = sealCallCard('+447700900123', '+447000000002', 1_000_000)
assert.ok(!t.includes('7700900123'))
assert.deepEqual(openCallCard(t, 1_000_000), { from: '+447700900123', to: '+447000000002' })
assert.equal(openCallCard(t, 1_000_000 + 16 * 60_000), null)
assert.equal(openCallCard(t.slice(0, -2) + (t.endsWith('A') ? 'BB' : 'AA'), 1_000_000), null)
assert.equal(openCallCard('garbage'), null)

console.log('callerid: all tests passed')
