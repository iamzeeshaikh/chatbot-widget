// One question about one email that Gmail put in Spam: is the sender a
// customer of ours, or somebody selling to us?
//
// Owner's rule (4 Dec 2026): Spam is checked too, so that no enquiry is left
// there. Gmail's Spam on the site inboxes is almost all suppliers, SEO and link
// sellers, and it also holds real customers (22 quote requests in one week).
// Filing all of it would bury the team; filing none of it loses orders. So a
// stranger's email found in Spam becomes a lead only on a yes here, and a no
// is recorded with its reason where a person can list it.
//
// Used by the sports mailbox mirror (lib/emailsweep.ts) and, since 16 Dec 2026,
// by the packaging intake (lib/gmailintake.ts), which used to ask assessQuote
// ("is this a quote request?") and so turned real customers away.

import { llmComplete, CLAUDE_CHAT_MODEL } from './llm'

const SYSTEM = `You screen ONE email that a mail provider filed under Spam in the inbox of a business that makes and sells custom products to order. The business's website is given.

Decide whether the sender is a CUSTOMER of that business: a person, team, school, club or company that wants to buy, order, get a price or a sample from it, or is writing about an order they already placed or paid for.

NOT a customer: anyone offering or selling something TO the business (manufacturers, factories, exporters, suppliers, wholesalers, SEO, web or app development, design, guest posts, backlinks, lead or contact lists, marketing, logistics), newsletters and automated notices, investment or partnership offers, job seekers, and payment scams (a message that only asks whether you ship and take credit cards and names no product).

A sender who wants our product made for them is a customer even when they are a reseller. A buyer is still a customer when what they ask for may be outside the business's range, when they ask about stock, delivery, samples or how to order rather than for a price, and when they follow up on an earlier quote or order. If it is genuinely unclear, answer true.

Reply with JSON only: {"customer": boolean, "reason": "one short sentence"}`

export interface SpamVerdict { customer: boolean; reason: string }

/** null = the model gave no usable answer; the caller records nothing and asks again next run. */
export async function customerVerdict(o: { site: string; from: string; subject: string; body: string }): Promise<SpamVerdict | null> {
  const r = await llmComplete({
    feature: 'spamgate',
    system: SYSTEM,
    messages: [{ role: 'user', content: `Website: ${o.site}\nFrom: ${o.from}\nSubject: ${o.subject}\n\n${o.body.slice(0, 5000)}` }],
    maxTokens: 800, anthropicMaxTokens: 200, temperature: 0,
    model: CLAUDE_CHAT_MODEL, timeoutMs: 25000,
  })
  if (r.error) return null
  const m = r.text.match(/\{[\s\S]*\}/)
  if (!m) return null
  try {
    const j = JSON.parse(m[0]) as { customer?: unknown; reason?: unknown }
    if (typeof j.customer !== 'boolean') return null
    return { customer: j.customer, reason: typeof j.reason === 'string' ? j.reason.trim().slice(0, 200) : '' }
  } catch { return null }
}
