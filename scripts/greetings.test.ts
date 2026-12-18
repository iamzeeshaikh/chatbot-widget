// Opening sequence lines for packaging + ZeeDesk sites (lib/greetings.ts).
// Run: npm run test:greetings
import assert from 'node:assert/strict'
import { greetingFollowUps, productNoun, GREETING_DELAYS_MS } from '../lib/greetings.ts'
import { priceIn } from '../lib/botprice.ts'

assert.equal(productNoun('The Tin Boxes'), 'tin boxes')
assert.equal(productNoun('Shop CBD Boxes'), 'CBD boxes')
assert.equal(productNoun('The Greaseproof Paper UK'), 'greaseproof paper')
assert.equal(productNoun('Zee Pack'), 'packaging')
assert.equal(productNoun('Packmio'), 'packaging')
assert.equal(productNoun(null), 'packaging')
assert.deepEqual(GREETING_DELAYS_MS, [20000, 45000, 90000])

const names = ['The Tin Boxes', 'Shop Cardboard Boxes', 'The Paper Cups', 'Zee Pack', 'Packmio', 'Inserts Hub', 'The Greaseproof Paper UK', 'Shop CBD Boxes', 'The Custom Labels', 'The Bottle Neckers', 'Lead Generation']
const seen = new Set<string>()
for (const [i, n] of names.entries()) {
  const id = `site${i}-${n}`
  const lines = greetingFollowUps(id, n)
  assert.equal(lines.length, 3)
  assert.deepEqual(greetingFollowUps(id, n), lines, 'stable per site')
  for (const l of lines) {
    assert.equal(priceIn(l), null, `no price: ${l}`)
    assert.doesNotMatch(l, /\d|free|sample|ship|deliver|day|minimum|MOQ|colour|color|\$|£/i, `no figure or claim: ${l}`)
    assert.ok((l.match(/\?/g) ?? []).length <= 1, `one question at most: ${l}`)
    assert.doesNotMatch(l, /(?:packaging|paper) are for/, l)
    assert.ok(l.length <= 120, l)
  }
  seen.add(lines.join('|'))
}
assert.ok(seen.size >= names.length - 1, 'sites read differently')
console.log('greetings ok')
