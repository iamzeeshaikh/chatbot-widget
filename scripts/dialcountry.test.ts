// The dial pad's country codes (lib/dialcountry.ts). Run: npm run test:dialcountry
import assert from 'node:assert/strict'
import { normaliseDialed, countryOfE164, dialCountryForDomain, isDialCountry, DIAL_COUNTRIES, DEFAULT_DIAL_COUNTRY, dialPlaceholderSite, dialCountryPhrase } from '../lib/dialcountry.ts'
import { SITE_DOMAINS } from '../lib/sitedomains.ts'
import { workspaceSites, isRetiredLeadSite } from '../lib/workspaces.ts'

let n = 0
const ok = (typed: string, c: 'US' | 'GB' | 'AU' = 'US') => {
  const r = normaliseDialed(typed, c)
  assert.ok(r.ok, `${typed} on ${c}: ${!r.ok ? r.error : ''}`)
  n++
  return r.ok ? r.e164 : ''
}
const bad = (typed: string, c: 'US' | 'GB' | 'AU' = 'US') => {
  const r = normaliseDialed(typed, c)
  assert.ok(!r.ok, `${typed} on ${c} should be refused, got ${r.ok ? r.e164 : ''}`)
  n++
}

assert.equal(DEFAULT_DIAL_COUNTRY, 'US')
assert.deepEqual(DIAL_COUNTRIES.map((c) => c.label), ['+1', '+44', '+61'])
assert.ok(isDialCountry('AU') && !isDialCountry('NZ') && !isDialCountry(''))

// US / Canada
assert.equal(ok('(213) 449-3746'), '+12134493746')
assert.equal(ok('213.449.3746'), '+12134493746')
assert.equal(ok('1 213 449 3746'), '+12134493746')
assert.equal(ok('416 555 0199'), '+14165550199') // Canada
bad('449-3746'); bad('0213 449 3746'); bad('12345678901234')

// UK
assert.equal(ok('07900 255746', 'GB'), '+447900255746')
assert.equal(ok('7900255746', 'GB'), '+447900255746')
assert.equal(ok('44 7900 255746', 'GB'), '+447900255746')
assert.equal(ok('020 7946 0018', 'GB'), '+442079460018')
assert.equal(ok('01632 960961', 'GB'), '+441632960961')
bad('0790025', 'GB'); bad('079002557461234', 'GB')

// Australia
assert.equal(ok('0412 345 678', 'AU'), '+61412345678')
assert.equal(ok('412345678', 'AU'), '+61412345678')
assert.equal(ok('02 9876 5432', 'AU'), '+61298765432')
assert.equal(ok('61 412 345 678', 'AU'), '+61412345678')
bad('0112345678', 'AU'); bad('04123456', 'AU'); bad('0412 345 6789', 'AU')

// A typed code always wins over the picked country.
assert.equal(ok('+44 7900 255746', 'US'), '+447900255746')
assert.equal(ok('+61 412 345 678', 'GB'), '+61412345678')
assert.equal(ok('+1 213 449 3746', 'AU'), '+12134493746')
assert.equal(ok('0044 7900 255746', 'US'), '+447900255746')
assert.equal(ok('011 44 7900 255746', 'US'), '+447900255746')
assert.equal(ok('+92 300 1234567', 'GB'), '+923001234567')
bad('+12'); bad('+0447900255746'); bad(''); bad('abc')

const r = normaliseDialed('07900 255746', 'GB')
assert.ok(r.ok && r.country === 'GB')
assert.equal(countryOfE164('+61412345678'), 'AU')
assert.equal(countryOfE164('+923001234567'), null)

// Which country a site is in.
assert.equal(dialCountryForDomain('ordercardboardboxes.co.uk'), 'GB')
assert.equal(dialCountryForDomain('www.example.com.au'), 'AU')
assert.equal(dialCountryForDomain('example.co.nz'), 'US')
assert.equal(dialCountryForDomain('shopcardboardboxes.com'), 'US')

// The placeholder site of a new record: the workspace's first site of that country.
const pk = dialPlaceholderSite('GB', workspaceSites('packaging'), SITE_DOMAINS, isRetiredLeadSite)
assert.ok(pk && /\.co\.uk$/.test(SITE_DOMAINS[pk]), `packaging UK placeholder: ${pk}`)
assert.ok(workspaceSites('packaging').includes(pk!))
const zd = dialPlaceholderSite('GB', workspaceSites('zeedesk'), SITE_DOMAINS, isRetiredLeadSite)
assert.ok(zd && /\.co\.uk$/.test(SITE_DOMAINS[zd]) && workspaceSites('zeedesk').includes(zd), `ZeeDesk UK placeholder: ${zd}`)
assert.equal(dialPlaceholderSite('US', workspaceSites('packaging'), SITE_DOMAINS), null, 'US keeps the old rule')
assert.equal(dialPlaceholderSite(null, workspaceSites('packaging'), SITE_DOMAINS), null, 'an international number keeps the old rule')
assert.equal(dialPlaceholderSite('AU', ['a', 'b'], { a: 'a.com', b: 'b.co.uk' }), null, 'no Australian site: old rule')
assert.equal(dialPlaceholderSite('GB', ['a', 'b', 'c'], { a: 'a.com', b: 'b.co.uk', c: 'c.co.uk' }, (s) => s === 'b'), 'c', 'a retired site is skipped')
assert.equal(dialCountryPhrase('GB'), 'a UK')
assert.equal(dialCountryPhrase('AU'), 'an Australian')
n += 14

console.log(`dialcountry: ${n} checks passed`)
