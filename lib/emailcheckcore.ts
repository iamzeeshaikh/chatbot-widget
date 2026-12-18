// Is this customer address going to work? The pure half (no DNS, no database),
// so `npm run test:emailcheck` runs it. lib/emailcheck.ts adds the MX lookup.
//
// 18 Dec 2026: the bot drafted to janeane@tatsuetea.com (the real domain is
// tatsutea.com) and to tausifrubab7@gmail.con; both bounced, and the customer
// heard nothing until an agent noticed. An obvious typo of a big mail provider
// is caught here before anything is sent; a domain that does not exist is
// caught by the DNS half.
//
// It fails SAFE in the direction that matters: a flagged address is never
// dropped, it goes to a person with a task to get the right one. So a rule
// here may be a little eager, but it must never flag a real provider.

export interface AddressProblem {
  /** Short reason shown in the task title and the bot's ledger. */
  reason: string
  /** The address the customer probably meant, when we can tell. */
  suggestion?: string
}

/** Real mail domains that sit one letter away from a big provider's name. */
const REAL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'ymail.com', 'mail.com', 'email.com', 'gmx.com', 'gmx.net', 'gmx.de', 'gmx.co.uk',
  'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'aol.com', 'aim.com', 'msn.com', 'live.com', 'me.com',
  'mac.com', 'proton.me', 'protonmail.com', 'pm.me', 'zoho.com', 'comcast.net', 'att.net', 'verizon.net',
  'sbcglobal.net', 'bellsouth.net', 'cox.net', 'charter.net', 'earthlink.net', 'btinternet.com', 'sky.com',
  'rocketmail.com', 'hotmail.co.uk', 'yahoo.co.uk', 'outlook.co.uk', 'live.co.uk', 'icloud.co.uk',
])

/** Real words a provider name is one letter from; never a typo on their own. */
const GENERIC_NAMES = new Set(['mail', 'email', 'ymail', 'gmx', 'hmail', 'outlook', 'yahoo', 'hotmail', 'gmail'])

/** Providers whose name a typo is measured against, with what they really end in. */
const PROVIDERS: { name: string; domain: string; tlds: RegExp }[] = [
  { name: 'gmail', domain: 'gmail.com', tlds: /^com$/ },
  { name: 'googlemail', domain: 'googlemail.com', tlds: /^com$/ },
  { name: 'yahoo', domain: 'yahoo.com', tlds: /^(com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/ },
  { name: 'hotmail', domain: 'hotmail.com', tlds: /^(com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/ },
  { name: 'outlook', domain: 'outlook.com', tlds: /^(com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/ },
  { name: 'icloud', domain: 'icloud.com', tlds: /^com$/ },
  { name: 'protonmail', domain: 'protonmail.com', tlds: /^(com|ch)$/ },
  { name: 'btinternet', domain: 'btinternet.com', tlds: /^com$/ },
  { name: 'comcast', domain: 'comcast.net', tlds: /^net$/ },
  { name: 'sbcglobal', domain: 'sbcglobal.net', tlds: /^net$/ },
  { name: 'bellsouth', domain: 'bellsouth.net', tlds: /^net$/ },
]

/** Endings that are never a real top-level domain but are a slip of ".com". */
const COM_SLIPS = new Set(['con', 'cmo', 'ocm', 'comm', 'cpm', 'vom', 'xom', 'coom', 'cim', 'om', 'cm', 'c', 'co,', 'clm', 'col', 'comn'])

/** Damerau–Levenshtein (optimal string alignment), capped: we only care about 0, 1, 2+. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > 2) return 3
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

export function domainOf(address: string): string {
  const at = address.lastIndexOf('@')
  return at < 0 ? '' : address.slice(at + 1).trim().toLowerCase().replace(/\.$/, '')
}

/**
 * An address that is obviously mistyped: gmail.con, gmial.com, hotmial.com,
 * yaho.com, outlok.com, gmail.co … null when it looks fine (or when we cannot
 * tell — the DNS check is the second line).
 */
export function typoProblem(address: string): AddressProblem | null {
  const a = String(address ?? '').trim().toLowerCase()
  const at = a.lastIndexOf('@')
  if (at < 1) return null
  const local = a.slice(0, at)
  const domain = domainOf(a)
  if (!domain || REAL_DOMAINS.has(domain)) return null
  const dot = domain.indexOf('.')
  const name = dot < 0 ? domain : domain.slice(0, dot)
  const tld = dot < 0 ? '' : domain.slice(dot + 1)
  const fix = (d: string, why: string): AddressProblem => ({ reason: why, suggestion: `${local}@${d}` })

  // "gmail" with no ending at all, or a ".con"-style slip after any domain.
  if (!tld) {
    const p = PROVIDERS.find((x) => editDistance(name, x.name) <= 1)
    return p ? fix(p.domain, `"${domain}" has no ending — probably ${p.domain}`) : { reason: `"${domain}" has no ending like .com` }
  }
  const lastLabel = tld.split('.').pop() ?? ''
  for (const p of PROVIDERS) {
    if (name === p.name) {
      // The provider itself, with an ending it does not use: gmail.con, gmail.co.
      if (!p.tlds.test(tld)) return fix(p.domain, `"${domain}" is not ${p.name}'s address — probably ${p.domain}`)
      return null
    }
  }
  // A misspelt provider name: gmial.com, hotmial.com, yaho.com, outlok.com.
  // Only when the name IS the registered label (name.com, name.co.uk): in
  // email.shc.edu or mail.instinct.com it is a company's own subdomain.
  const registrable = /^([a-z]{2,}|co\.[a-z]{2}|com\.[a-z]{2}|con|cmo|ocm|comm)$/.test(tld)
  if (registrable && name.length >= 4 && !GENERIC_NAMES.has(name)) {
    for (const p of PROVIDERS) {
      const dist = editDistance(name, p.name)
      if (dist === 1 || (dist === 2 && p.name.length >= 7)) {
        return fix(p.domain, `"${domain}" looks like a misspelling of ${p.domain}`)
      }
    }
  }
  if (COM_SLIPS.has(lastLabel)) {
    const fixed = domain.slice(0, domain.length - lastLabel.length) + 'com'
    return fix(fixed, `".${lastLabel}" is not a real ending — probably ${fixed}`)
  }
  return null
}

// ── Bounces ──────────────────────────────────────────────────────────────────

const BOUNCE_SENDER = /(^|[^a-z])(mailer-daemon|postmaster)@/i
const BOUNCE_SUBJECT = /(delivery status notification \((failure|delay)\)|undeliver(able|ed)|delivery (has )?failed|mail delivery (failed|subsystem)|returned mail|failure notice|address not found|message not delivered|could not be delivered)/i

/** A delivery-failure notice (Gmail's Mail Delivery Subsystem, a postmaster). Delays are not failures. */
export function isBounce(m: { from?: string | null; subject?: string | null; body?: string | null }): boolean {
  const from = String(m.from ?? '')
  const subject = String(m.subject ?? '')
  if (/\(delay\)|delayed|delivery incomplete/i.test(subject)) return false
  if (BOUNCE_SENDER.test(from)) return true
  return BOUNCE_SUBJECT.test(subject) && /wasn't delivered|was not delivered|couldn't be delivered|could not be delivered|address not found|does not exist|user unknown|no such user|undeliverable/i.test(String(m.body ?? ''))
}

/**
 * Which address failed, and why, read from the notice. `sentTo` is the address
 * on our own email — the fallback when the notice names nobody.
 */
export function bounceDetails(body: string | null | undefined, sentTo?: string | null): { address: string | null; reason: string } {
  const text = String(body ?? '').replace(/\s+/g, ' ')
  const named = /(?:wasn't|was not|couldn't be|could not be) delivered to\s+<?([^\s<>@]+@[^\s<>]+?)>?[.,]?\s+(?:because|their|the )/i.exec(text)
    ?? /your message to\s+<?([^\s<>@]+@[^\s<>]+?)>?\s+has been blocked/i.exec(text)
    ?? /(?:Final-Recipient|Original-Recipient):\s*rfc822;\s*<?([^\s<>@]+@[^\s<>]+?)>?(?:\s|$)/i.exec(text)
    ?? /\b([\w.+-]+@[\w-]+(?:\.[\w-]+)+)\b[^.]{0,40}(?:does not exist|user unknown|no such user|address not found|mailbox unavailable)/i.exec(text)
  const fallback = String(sentTo ?? '').trim().toLowerCase()
  const address = (named?.[1] ?? '').replace(/[.,;]+$/, '').toLowerCase() || fallback || null
  let reason = 'the address could not receive mail'
  if (/domain [^ ]+ couldn't be found|domain .* could not be found|host or domain name not found|domain not found|DNS Error/i.test(text)) reason = 'that domain does not exist'
  else if (/address couldn't be found|address not found|does not exist|user unknown|no such user|mailbox unavailable|recipient (address )?rejected|invalid recipient/i.test(text)) reason = 'no such mailbox'
  else if (/(mailbox|inbox) (is )?full|over quota|quota exceeded/i.test(text)) reason = 'their mailbox is full'
  else if (/blocked|rejected|policy|spam/i.test(text)) reason = 'their mail server refused it'
  return { address, reason }
}

/** The agent's task when a sent email bounced. */
export function bounceTaskTitle(address: string, reason: string, who?: string | null): string {
  const name = who && who.trim() && who.trim().toLowerCase() !== address.toLowerCase() ? ` for ${who.trim()}` : ''
  return `Email to ${address} bounced (${reason}) — get the correct email${name}`.slice(0, 200)
}

/** The agent's task when the bot held back because the address looks wrong. */
export function wrongAddressTaskTitle(address: string, problem: AddressProblem, who?: string | null): string {
  const name = who && who.trim() && who.trim().toLowerCase() !== address.toLowerCase() ? who.trim() : 'the customer'
  return `Get the correct email from ${name} — ${address} looks wrong (${problem.reason}). The bot did not email them`.slice(0, 200)
}

export function newNoteId(): string {
  return `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}
