// A caller's number, the way a person reads it, with the country it belongs to.
//
// Client-safe and pure (no I/O). Used by the incoming-call card (lib/callerid.ts,
// ported from WizPack 18 Dec 2026). Only the calling code is inferred: Twilio always
// hands us E.164 ("+447700900123"), and a number typed without one is shown as
// typed rather than guessed at.
//
// Test: npm run test:callerid

/** Calling code → country. Longest code wins, so "+971" is not read as "+97". */
const CODES: Record<string, string> = {
  '1': 'United States / Canada', '44': 'United Kingdom', '61': 'Australia', '64': 'New Zealand',
  '353': 'Ireland', '92': 'Pakistan', '91': 'India', '971': 'United Arab Emirates', '966': 'Saudi Arabia',
  '974': 'Qatar', '965': 'Kuwait', '973': 'Bahrain', '968': 'Oman', '49': 'Germany', '33': 'France',
  '34': 'Spain', '39': 'Italy', '31': 'Netherlands', '32': 'Belgium', '41': 'Switzerland', '43': 'Austria',
  '45': 'Denmark', '46': 'Sweden', '47': 'Norway', '48': 'Poland', '351': 'Portugal', '30': 'Greece',
  '27': 'South Africa', '234': 'Nigeria', '254': 'Kenya', '20': 'Egypt', '90': 'Turkey', '86': 'China',
  '852': 'Hong Kong', '65': 'Singapore', '60': 'Malaysia', '63': 'Philippines', '62': 'Indonesia',
  '66': 'Thailand', '84': 'Vietnam', '81': 'Japan', '82': 'South Korea', '52': 'Mexico', '55': 'Brazil',
  '54': 'Argentina', '57': 'Colombia', '56': 'Chile', '880': 'Bangladesh', '94': 'Sri Lanka', '972': 'Israel',
}

/** North American area codes that are Canada (so "+1" can say which). */
const CANADA = new Set(['204', '226', '236', '249', '250', '263', '289', '306', '343', '354', '365', '367', '368', '382', '387', '403', '416', '418', '428', '431', '437', '438', '450', '468', '474', '506', '514', '519', '548', '579', '581', '584', '587', '600', '604', '613', '639', '647', '672', '683', '705', '709', '742', '753', '778', '780', '782', '807', '819', '825', '867', '873', '879', '902', '905'])

export interface FormattedPhone {
  /** "+1 (213) 449-3746", "+44 7700 900123"; the input as typed when it cannot be read. */
  display: string
  /** "United States", "United Kingdom", … or '' when unknown. */
  country: string
  /** E.164 when it could be read ("+12134493746"), else ''. */
  e164: string
}

function group(digits: string, sizes: number[]): string {
  const out: string[] = []
  let i = 0
  for (const n of sizes) { if (i >= digits.length) break; out.push(digits.slice(i, i + n)); i += n }
  if (i < digits.length) out.push(digits.slice(i))
  return out.join(' ')
}

export function formatPhone(raw: string | null | undefined): FormattedPhone {
  const typed = String(raw ?? '').replace(/^whatsapp:/, '').trim()
  let digits = typed.replace(/\D/g, '')
  if (!digits) return { display: typed, country: '', e164: '' }
  const plus = typed.startsWith('+') || typed.startsWith('00')
  if (typed.startsWith('00')) digits = digits.slice(2)
  // A bare 10-digit number is North American here, the same rule lib/identity.ts dialable() uses.
  if (!plus && digits.length === 10 && !digits.startsWith('0')) digits = `1${digits}`
  else if (!plus && !(digits.length === 11 && digits.startsWith('1'))) return { display: typed, country: '', e164: '' }

  const code = [3, 2, 1].map((n) => digits.slice(0, n)).find((c) => CODES[c])
  if (!code) return { display: `+${group(digits, [3, 3, 4])}`, country: '', e164: `+${digits}` }
  const rest = digits.slice(code.length)
  const e164 = `+${digits}`
  if (code === '1' && rest.length === 10) {
    const area = rest.slice(0, 3)
    return { display: `+1 (${area}) ${rest.slice(3, 6)}-${rest.slice(6)}`, country: CANADA.has(area) ? 'Canada' : 'United States', e164 }
  }
  if (code === '44') {
    // Mobiles and most lines: 4 + 6 ("7700 900123"); London/2x numbers: 2 + 4 + 4.
    const disp = rest.startsWith('2') && rest.length === 10 ? group(rest, [2, 4, 4]) : group(rest, [4, 6])
    return { display: `+44 ${disp}`, country: CODES[code], e164 }
  }
  if (code === '61' || code === '64') return { display: `+${code} ${group(rest, [rest.startsWith('4') || rest.startsWith('2') ? 3 : 1, 3, 3])}`, country: CODES[code], e164 }
  if (code === '92') return { display: `+92 ${group(rest, [3, 7])}`, country: CODES[code], e164 }
  return { display: `+${code} ${group(rest, [3, 3, 4])}`, country: CODES[code], e164 }
}

/** The number for a member who may not read it: only the last three digits. */
export function maskPhoneTail(raw: string | null | undefined): string {
  const d = String(raw ?? '').replace(/\D/g, '')
  return d.length >= 7 ? `••• ••• ${d.slice(-3)}` : '••••••'
}
