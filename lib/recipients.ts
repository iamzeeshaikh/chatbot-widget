// Who an email on a lead may go to: To, Cc and Bcc, checked in one place for
// every route that sends one (composer, price quote, payment link, bot draft).
//
// The rule that was already here stays: an agent's email goes to the LEAD.
// The company's own Gmail must not be a way to send a customer list to a
// private address. What is added (CSR request, 17 Dec 2026: "Google lets you
// add your own email") is who else may be put on it:
//
//   admin                 anyone, in any field.
//   everyone else
//     To                  the lead, always first. Extra people: see Cc.
//     Cc, extra To        the customer's colleagues (same domain as the lead),
//                         anyone who has written or been copied on this lead
//                         (`known`), and company addresses (below).
//     Bcc                 company addresses only: a hidden copy to yourself or
//                         a team lead, never to an outside address.
//   contacts hidden       the lead only. A copy to themselves would show them
//                         the address they are not allowed to read.
//
// A company address is one on a site's own domain or the team's (lib/
// customercc.ts isOurAddress), or the sender's own login.
//
// Nothing is dropped in silence: an address that is not allowed is refused by
// name, so the agent knows the copy did not go. Pure, no I/O.
import { isOurAddress } from './customercc'

export const MAX_PER_FIELD = 10
export const MAX_RECIPIENTS = 20

const ONE = /^[^\s@,;<>"']+@[^\s@,;<>"']+\.[^\s@,;<>"']{2,}$/
const lower = (v: string) => v.trim().toLowerCase()
const domainOf = (v: string) => lower(v).split('@')[1] ?? ''

/**
 * Splits what a person typed into addresses. Commas, semicolons and new lines
 * separate; "Jane Doe <jane@shop.com>" gives jane@shop.com. The first entry
 * that is not an address is returned as `bad`.
 */
export function parseRecipients(v: string | null | undefined): { ok: true; list: string[] } | { ok: false; bad: string } {
  const list: string[] = []
  for (const raw of String(v ?? '').split(/[,;\n]+/)) {
    const part = raw.trim()
    if (!part) continue
    const angle = /<\s*([^<>]+?)\s*>\s*$/.exec(part)
    const addr = (angle ? angle[1] : part).trim()
    // A CR/LF can never reach a header: the split and the pattern both refuse it.
    if (!ONE.test(addr)) return { ok: false, bad: part.slice(0, 80) }
    if (!list.some((a) => lower(a) === lower(addr))) list.push(addr)
  }
  return { ok: true, list }
}

export interface RecipientRules {
  isAdmin: boolean
  /** May this member see customer addresses (lib/pii.ts)? */
  canSee: boolean
  /** The lead's address from OUR rows, '' when it has none. */
  lead: string
  /** The sender's login. */
  member: string
  /** Addresses that wrote to us or were copied on this lead. */
  known?: string[]
}

export type Recipients =
  | { ok: true; to: string[]; cc: string[]; bcc: string[] }
  | { ok: false; error: string; status: number }

const refuse = (error: string, status = 400): Recipients => ({ ok: false, error, status })

/** A company address for this sender: a site's or the team's domain, or their own login. */
export function isCompanyAddress(addr: string, member: string): boolean {
  return isOurAddress(lower(addr)) || lower(addr) === lower(member)
}

/**
 * Bcc on its own, for the routes whose To and Cc are fixed by the server (the
 * bot draft, the price quote): anyone for an admin, company addresses for an
 * agent, nobody for a member who may not see contacts.
 */
export function resolveBcc(bcc: string | null | undefined, rules: { isAdmin: boolean; canSee: boolean; member: string; taken?: string[] }):
  { ok: true; bcc: string[] } | { ok: false; error: string; status: number } {
  if (!rules.isAdmin && !rules.canSee) return { ok: true, bcc: [] }
  const parsed = parseRecipients(bcc)
  if (!parsed.ok) return { ok: false, error: `"${parsed.bad}" is not a valid Bcc address.`, status: 400 }
  const taken = new Set((rules.taken ?? []).map(lower))
  const list = parsed.list.filter((a) => !taken.has(lower(a)))
  if (list.length > MAX_PER_FIELD) return { ok: false, error: `Bcc can hold up to ${MAX_PER_FIELD} addresses.`, status: 400 }
  const hidden = rules.isAdmin ? undefined : list.find((a) => !isCompanyAddress(a, rules.member))
  if (hidden) return { ok: false, error: `${hidden} cannot be a Bcc. A hidden copy can only go to a company address, such as your own.`, status: 403 }
  return { ok: true, bcc: list }
}

export function resolveRecipients(input: { to?: string; cc?: string; bcc?: string }, rules: RecipientRules): Recipients {
  // The address on file, which on a few old leads is two addresses in one field.
  const onFile = parseRecipients(rules.lead)
  if (!onFile.ok) return refuse(`"${onFile.bad}" is not a valid email address.`)
  const leads = onFile.list
  const lead = leads[0] ?? ''
  // A member who may not see contacts was shown a mask in To and no Cc/Bcc at
  // all: whatever the browser posts back is not an address list.
  if (!rules.isAdmin && !rules.canSee) {
    if (!lead) return refuse('This lead has no email address on file, so it cannot be emailed.')
    return { ok: true, to: leads, cc: [], bcc: [] }
  }

  const cc = parseRecipients(input.cc)
  if (!cc.ok) return refuse(`"${cc.bad}" is not a valid Cc address.`)
  const bcc = parseRecipients(input.bcc)
  if (!bcc.ok) return refuse(`"${bcc.bad}" is not a valid Bcc address.`)
  const typedTo = parseRecipients(input.to)

  let to: string[]
  if (rules.isAdmin) {
    if (!typedTo.ok) return refuse(`"${typedTo.bad}" is not a valid email address.`)
    if (typedTo.list.length === 0) return refuse('A recipient is required.')
    to = typedTo.list
  } else {
    if (!lead) return refuse('This lead has no email address on file, so it cannot be emailed.')
    if (!typedTo.ok) return refuse(`"${typedTo.bad}" is not a valid email address.`)
    // The lead is always addressed, whatever was typed; anyone else typed in
    // To is an extra person and is checked like a Cc.
    to = [...leads, ...typedTo.list.filter((a) => !leads.some((l) => lower(l) === lower(a)))]
  }

  // One person, one copy: To wins over Cc, Cc over Bcc.
  const seen = new Set(to.map(lower))
  const ccList = cc.list.filter((a) => (seen.has(lower(a)) ? false : (seen.add(lower(a)), true)))
  const bccList = bcc.list.filter((a) => (seen.has(lower(a)) ? false : (seen.add(lower(a)), true)))

  for (const [name, list] of [['To', to], ['Cc', ccList], ['Bcc', bccList]] as const) {
    if (list.length > MAX_PER_FIELD) return refuse(`${name} can hold up to ${MAX_PER_FIELD} addresses.`)
  }
  if (to.length + ccList.length + bccList.length > MAX_RECIPIENTS) return refuse(`An email can go to up to ${MAX_RECIPIENTS} addresses in all.`)

  if (!rules.isAdmin) {
    const company = (a: string) => isCompanyAddress(a, rules.member)
    const leadDomain = domainOf(lead)
    const leadDomains = new Set(leads.map(domainOf).filter(Boolean))
    const known = new Set((rules.known ?? []).map(lower))
    const customerSide = (a: string) => leadDomains.has(domainOf(a)) || known.has(lower(a))
    const open = [...to.slice(leads.length), ...ccList].find((a) => !company(a) && !customerSide(a))
    if (open) {
      return refuse(`${open} cannot be added to this email. You can copy the customer's colleagues${leadDomain ? ` (@${leadDomain})` : ''}, people already on this conversation, and company addresses. To email anyone else, ask an admin.`, 403)
    }
    const hidden = bccList.find((a) => !company(a))
    if (hidden) return refuse(`${hidden} cannot be a Bcc. A hidden copy can only go to a company address, such as your own.`, 403)
  }
  return { ok: true, to, cc: ccList, bcc: bccList }
}
