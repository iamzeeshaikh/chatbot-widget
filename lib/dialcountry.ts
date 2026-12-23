// The dial pad's country codes (packaging + ZeeDesk, ported from WizPack
// 21 Dec 2026): +1 US/Canada, +44 UK, +61 Australia.
//
// A number typed with + (or 00 / 011) is dialled as typed. A number typed
// without a code gets the country picked on the pad, read the way people in
// that country write it: "07900 255746" on +44 is +447900255746, "0412 345 678"
// on +61 is +61412345678, "(213) 449-3746" on +1 is +12134493746. Anything that
// cannot be a number of the picked country is refused with a plain reason, never
// guessed: a wrong country code rings a stranger.
//
// The sports dashboard keeps its old pad: this file is used only where the
// workspace behaves like packaging (app/components/DialPad.tsx,
// app/api/calls/target/route.ts).
//
// Pure and client-safe. Test: npm run test:dialcountry

export type DialCountry = 'US' | 'GB' | 'AU'

export const DIAL_COUNTRIES: readonly { id: DialCountry; code: string; label: string; name: string }[] = [
  { id: 'US', code: '1', label: '+1', name: 'US / Canada' },
  { id: 'GB', code: '44', label: '+44', name: 'UK' },
  { id: 'AU', code: '61', label: '+61', name: 'Australia' },
]

export const DEFAULT_DIAL_COUNTRY: DialCountry = 'US'

export function isDialCountry(v: unknown): v is DialCountry {
  return v === 'US' || v === 'GB' || v === 'AU'
}

export type Dialed = { ok: true; e164: string; country: DialCountry | null } | { ok: false; error: string }

const codeOf = (c: DialCountry) => DIAL_COUNTRIES.find((x) => x.id === c)!.code

/** The country an E.164 number is in, when it is one of the pad's three. */
export function countryOfE164(e164: string): DialCountry | null {
  if (/^\+1\d{10}$/.test(e164)) return 'US'
  if (/^\+44\d{9,10}$/.test(e164)) return 'GB'
  if (/^\+61\d{9}$/.test(e164)) return 'AU'
  return null
}

export function normaliseDialed(typed: string | null | undefined, country: DialCountry = DEFAULT_DIAL_COUNTRY): Dialed {
  const t = String(typed ?? '').trim()
  let d = t.replace(/\D/g, '')
  if (!d) return { ok: false, error: 'Type a phone number.' }
  // International forms: +…, 00…, and the North American 011… exit code.
  let intl = t.startsWith('+')
  if (!intl && d.startsWith('00')) { d = d.slice(2); intl = true }
  else if (!intl && country === 'US' && d.startsWith('011')) { d = d.slice(3); intl = true }
  if (intl) {
    if (d.length < 8 || d.length > 15 || d.startsWith('0')) return { ok: false, error: 'That international number is not complete.' }
    const e164 = `+${d}`
    return { ok: true, e164, country: countryOfE164(e164) }
  }
  const code = codeOf(country)
  if (country === 'US') {
    if (d.length === 11 && d.startsWith('1')) d = d.slice(1)
    if (d.length !== 10) return { ok: false, error: 'A US or Canada number has 10 digits (area code + number).' }
    if (/^[01]/.test(d)) return { ok: false, error: 'A US or Canada area code cannot start with 0 or 1.' }
    return { ok: true, e164: `+1${d}`, country: 'US' }
  }
  if (country === 'GB') {
    if (d.startsWith('44') && (d.length === 11 || d.length === 12)) d = d.slice(2)
    if (d.startsWith('0')) d = d.slice(1)
    if (d.length < 9 || d.length > 10 || d.startsWith('0')) return { ok: false, error: 'A UK number is 0 and 10 digits, like 07700 900123.' }
    return { ok: true, e164: `+${code}${d}`, country: 'GB' }
  }
  // AU
  if (d.startsWith('61') && d.length === 11) d = d.slice(2)
  if (d.startsWith('0')) d = d.slice(1)
  if (d.length !== 9 || !/^[2-578]/.test(d)) return { ok: false, error: 'An Australian number is 0 and 9 digits, like 0412 345 678 or 02 9876 5432.' }
  return { ok: true, e164: `+${code}${d}`, country: 'AU' }
}

/** Which country a site's customers are in, read off its domain ending. */
export function dialCountryForDomain(domain: string | null | undefined): DialCountry {
  const d = String(domain ?? '').toLowerCase()
  if (/\.co\.uk$|\.uk$/.test(d)) return 'GB'
  if (/\.com\.au$|\.au$/.test(d)) return 'AU'
  return 'US'
}

/**
 * The site a NEW record opened from the dial pad is filed on when the number is
 * from the UK or Australia: the workspace's first site of that country, as a
 * labelled placeholder. That site decides the caller ID (lib/twilio.ts
 * callerIdForSite: a .co.uk lead rings out from the UK line), so the customer
 * sees a number of their own country. US numbers keep the old rule (null here:
 * the caller files them as before). Null too when the workspace has no site of
 * that country (no Australian sites today).
 */
export function dialPlaceholderSite(
  country: DialCountry | null,
  sites: readonly string[],
  domains: Record<string, string>,
  skip: (siteId: string) => boolean = () => false,
): string | null {
  if (country !== 'GB' && country !== 'AU') return null
  return sites.find((s) => !skip(s) && dialCountryForDomain(domains[s]) === country) ?? null
}

/** "a UK", "an Australian" … for the note on a record opened from the pad. */
export function dialCountryPhrase(country: DialCountry | null): string {
  return country === 'GB' ? 'a UK' : country === 'AU' ? 'an Australian' : country === 'US' ? 'a US / Canada' : 'an international'
}
