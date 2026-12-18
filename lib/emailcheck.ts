// Before the quote bot writes to a customer: does the address look like it
// will work? Typos come from lib/emailcheckcore.ts (pure); this adds the DNS
// question — does the domain exist and accept mail (an MX record, or at least
// an address record, which RFC 5321 also delivers to).
//
// Fails OPEN on uncertainty: a DNS timeout or server failure is "we do not
// know" and the bot carries on as before. Only a definite answer — the domain
// does not exist, or it publishes a null MX — holds the send. Answers are
// cached per domain for six hours in the process, so a run that sees forty
// gmail.com leads asks once.

import { promises as dns } from 'node:dns'
import { typoProblem, domainOf, type AddressProblem } from './emailcheckcore'

export type { AddressProblem } from './emailcheckcore'

const TTL_MS = 6 * 3600_000
const TIMEOUT_MS = 4000
const cache = new Map<string, { at: number; problem: AddressProblem | null }>()

/** Domains we never look up: the big providers always take mail. */
const KNOWN_GOOD = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail)\.[a-z.]+$/

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(Object.assign(new Error('dns timeout'), { code: 'ETIMEOUT' })), TIMEOUT_MS))])
}

const code = (e: unknown) => String((e as { code?: string })?.code ?? '')

/** The DNS half alone. null = fine or unknown. */
export async function domainProblem(domain: string): Promise<AddressProblem | null> {
  const d = domain.trim().toLowerCase()
  if (!d || KNOWN_GOOD.test(d)) return null
  const hit = cache.get(d)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.problem
  let problem: AddressProblem | null = null
  let known = true
  try {
    const mx = await withTimeout(dns.resolveMx(d))
    // RFC 7505 null MX: "this domain accepts no mail".
    if (mx.length && mx.every((r) => !r.exchange || r.exchange === '.')) problem = { reason: `${d} does not accept email` }
  } catch (e) {
    const c = code(e)
    if (c === 'ENOTFOUND') problem = { reason: `the domain ${d} does not exist` }
    else if (c === 'ENODATA') {
      // No MX: mail still goes to the domain's own address record, if any.
      try {
        const a = await withTimeout(dns.resolve4(d)).catch(async (e4) => {
          if (code(e4) === 'ENODATA') return withTimeout(dns.resolve6(d))
          throw e4
        })
        if (!a.length) problem = { reason: `${d} has no mail server` }
      } catch (e2) {
        const c2 = code(e2)
        if (c2 === 'ENODATA' || c2 === 'ENOTFOUND') problem = { reason: `${d} has no mail server` }
        else known = false
      }
    } else known = false // timeout, SERVFAIL, refused: we do not know
  }
  if (known) cache.set(d, { at: Date.now(), problem })
  return problem
}

/**
 * Why this address will probably not reach the customer, or null. Typo first
 * (no network), then DNS. Never throws.
 */
export async function addressProblem(address: string | null | undefined): Promise<AddressProblem | null> {
  const a = String(address ?? '').trim()
  if (!a) return null
  const typo = typoProblem(a)
  if (typo) return typo
  try { return await domainProblem(domainOf(a)) } catch { return null }
}
