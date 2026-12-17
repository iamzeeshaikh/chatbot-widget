// Speed-to-lead ladder — the decisions, pure (scripts/speedladder.test.ts).
//
// Owner, 2026-12-18: a new chat or a new enquiry must get a PERSON's reply in
// minutes, not hours. Packaging and ZeeDesk only; sports is never read.
//   0 min   push to the agents who are online now — new website enquiries on
//           packaging only: chats and ZeeDesk enquiries already push every
//           device of the desk the moment they arrive (api/chat, api/zd/intake).
//   5 min   still no person has replied → push the team leads and admins.
//   15 min  still nobody → email the owner (several due at once go in ONE
//           email, and at most one ladder email per desk per 15 minutes).
// One escalation per item per step (a ledger key, written before the send),
// silent as soon as a person answers, silent in quiet hours (04:00–12:00 PKT,
// the team's night) and for anything older than STALE_MIN when first seen, so
// a deploy or a missed run can never push a backlog.
// Assignment and routing are NOT touched here (owner excluded that).

export const STEP_ONLINE = 0
export const STEP_LEAD = 5
export const STEP_OWNER = 15
/** Past this an item is no longer "new": the 2 h / 24 h nudges own it. */
export const STALE_MIN = 60
/** Step 0 is only worth sending while the item is fresh. */
export const ONLINE_MAX_MIN = 10
export const OWNER_MAIL_GAP_MIN = 15

export type LadderStep = 0 | 5 | 15

export interface LadderItem {
  kind: 'chat' | 'lead'
  /** Chat session id, or the lead's id. */
  id: string
  ws: 'packaging' | 'zeedesk'
  siteId: string
  siteName: string
  name: string
  text: string
  /** When the customer first wrote (episode start). */
  since: string
  /** A person (not the bot) has replied. */
  answered: boolean
  /** Not a lead / spam / closed: never escalate. */
  closed?: boolean
}

export interface LadderPlan { step: LadderStep; key: string; item: LadderItem }

export const ladderKey = (step: LadderStep, it: Pick<LadderItem, 'kind' | 'id' | 'since'>) => `ladder${step}:${it.kind}:${it.id}:${it.since}`

export function ageMin(it: Pick<LadderItem, 'since'>, now: Date): number {
  return (now.getTime() - new Date(it.since).getTime()) / 60_000
}

export function planLadder(input: { now: Date; items: LadderItem[]; sent: Set<string>; quiet: boolean; lastOwnerMailAt?: Partial<Record<'packaging' | 'zeedesk', string>> }): { plans: LadderPlan[]; skipped: { key: string; why: string }[] } {
  const { now, items, sent, quiet } = input
  const plans: LadderPlan[] = []
  const skipped: { key: string; why: string }[] = []
  if (quiet) return { plans, skipped: items.map((it) => ({ key: `${it.kind}:${it.id}`, why: 'quiet hours' })) }
  for (const it of items) {
    if (it.answered || it.closed) continue
    const age = ageMin(it, now)
    if (age < 0 || age > STALE_MIN) continue
    // Step 0: packaging website enquiries only (see the header).
    if (it.kind === 'lead' && it.ws === 'packaging' && age <= ONLINE_MAX_MIN) {
      const k = ladderKey(0, it)
      if (!sent.has(k)) plans.push({ step: 0, key: k, item: it })
    }
    if (age >= STEP_LEAD) {
      const k = ladderKey(5, it)
      if (!sent.has(k)) plans.push({ step: 5, key: k, item: it })
    }
    if (age >= STEP_OWNER) {
      const k = ladderKey(15, it)
      if (sent.has(k)) continue
      const last = input.lastOwnerMailAt?.[it.ws]
      if (last && now.getTime() - new Date(last).getTime() < OWNER_MAIL_GAP_MIN * 60_000) { skipped.push({ key: k, why: 'owner was emailed under 15 min ago; next run' }); continue }
      plans.push({ step: 15, key: k, item: it })
    }
  }
  return { plans, skipped }
}

/** Where an item opens, relative to its desk's own domain. */
export function itemUrl(it: Pick<LadderItem, 'kind' | 'id' | 'siteId' | 'ws'>): string {
  if (it.kind === 'lead') return `/leads/quote-${encodeURIComponent(it.id)}`
  return it.ws === 'zeedesk' ? `/#chats/${encodeURIComponent(it.id)}` : `/?tab=conversations&session=${encodeURIComponent(it.id)}&site=${encodeURIComponent(it.siteId)}`
}

const mins = (n: number) => `${Math.max(0, Math.floor(n))} min`

export function pushCopy(p: LadderPlan, now: Date): { title: string; body: string } {
  const it = p.item
  const what = it.kind === 'chat' ? 'chat' : 'enquiry'
  if (p.step === 0) return { title: `New enquiry — ${it.siteName}`, body: `${it.name}: ${it.text}`.slice(0, 160) }
  return {
    title: `No reply yet: ${it.kind === 'chat' ? 'live chat' : 'new enquiry'} on ${it.siteName}`,
    body: `${it.name} has waited ${mins(ageMin(it, now))} for a person on this ${what}. ${it.text ? `"${it.text.slice(0, 100)}"` : ''}`.trim(),
  }
}

export function ownerMailCopy(desk: string, base: string, plans: LadderPlan[], now: Date): { subject: string; text: string } {
  const lines = plans.map((p) => {
    const it = p.item
    const url = `${base}${itemUrl(it)}`
    return `- ${it.kind === 'chat' ? 'Live chat' : 'Enquiry'} on ${it.siteName}: ${it.name}, waiting ${mins(ageMin(it, now))}${it.text ? ` — "${it.text.slice(0, 140)}"` : ''}\n  ${url}`
  })
  const n = plans.length
  return {
    subject: `${desk}: ${n} ${n === 1 ? 'customer has' : 'customers have'} had no reply from a person for 15+ minutes`,
    text: `${desk} — no person has replied yet:\n\n${lines.join('\n')}\n\nThe team leads were pushed at 5 minutes. This email goes once per customer, and at most every 15 minutes.`,
  }
}

/** The rows of a lead's record that mean a PERSON answered (same rule as lib/opportunities.ts). */
export function isHumanReplyRow(role: string, message: string): boolean {
  if (role === 'admin') return true
  let o: Record<string, unknown> | null = null
  try { o = JSON.parse(message) } catch { o = null }
  if (!o) return false
  if (role === 'crm_email') return o.bot !== true || !!o.reviewedBy
  if (role === 'crm_wa_out') return o.bot !== true
  if (role === 'crm_call') return !!o.by && /^(completed|in-progress|answered)$/i.test(String(o.status ?? ''))
  return false
}
