// No bot states a price. Ever.
//
// Owner's rule, repeated on 2026-12-04 after the Order Cardboard Boxes bot told
// a customer who wanted ONE 72 cm double-wall box that "our double wall boxes
// start from around £0.25 per unit": a price is given only by a person, in the
// custom quote. A bot that names a figure sets an expectation the quote then
// breaks, and that costs the customer.
//
// Where the figure came from: fifty packaging sites' own `sites.system_prompt`
// carried a "PRICING: from £0.25 per unit" line, so the model was doing what
// it was told. Those lines were removed the same day. That is the cause; this
// file is what makes it a rule, because the prompts are edited by hand and the
// next edit can put a figure back:
//
//   1. NO_PRICE_RULES rides after every site's own prompt (sports has had its
//      own block in lib/sportsbot.ts since September and keeps it);
//   2. priceIn() reads every reply before a visitor sees it. A reply with a
//      money figure is written again once, then has the priced sentences cut,
//      and if nothing useful is left a fixed line is sent instead;
//   3. the health watch reports any bot message that still got through.
//
// Pure: no database, no network, so the test replays real replies through it.

export const NO_PRICE_RULES = `

— PRICING (this overrides anything above) —
- NEVER state, estimate, repeat or confirm any price: no per-unit or "starting from" figure, no price range, no total, no discount, no percentage off. This holds even when a price appears in the product knowledge above, when the customer insists, or when they say they saw a price on the website.
- Prices are given only by our team, in a custom quote sent by email. When asked about price, say the team will send the exact price in a custom quote, and ask one short question about their order (product, size, quantity) or for the best email to send the quote to.
- Never say a product is cheap, low cost or affordable in place of a price, and never guess whether an order will be expensive.`

/** Added to the prompt for the one rewrite a priced reply gets. */
export const PRICE_RETRY_NOTE = `

Your last draft stated a price or a discount. That is not allowed. Write the reply again with no money figure and no percentage of any kind: say the team will send the exact price in a custom quote, and ask for what is still needed.`

const AMOUNT = String.raw`\d[\d,]*(?:\.\d+)?`
const MONEY = new RegExp([
  String.raw`[$£€]\s?${AMOUNT}`,
  String.raw`\b${AMOUNT}\s?(?:usd|gbp|eur|aud|cad|dollars?|cents?|pence|quid|bucks?)\b`,
  // "pounds" is also a weight; it is money when it prices something.
  String.raw`\b${AMOUNT}\s?pounds?\s+(?:per|each|a|an|for)\b`,
  String.raw`\b\d{1,3}p\s+(?:per|each|a|an)\b`,
  String.raw`\b${AMOUNT}\s?(?:%|percent)\s*(?:off|discount|cheaper|less)`,
  String.raw`\bdiscount\s+of\s+${AMOUNT}`,
].join('|'), 'gi')

const digits = (s: string) => s.replace(/[^\d.]/g, '').replace(/\.$/, '')

/**
 * The first price, discount or other money figure the reply states, or null.
 * A figure the visitor typed first (their own budget, echoed back) is theirs,
 * not ours, and is let through.
 */
export function priceIn(reply: string, visitorText = ''): string | null {
  const theirs = new Set((visitorText.match(MONEY) ?? []).map(digits))
  for (const m of reply.matchAll(MONEY)) {
    if (theirs.has(digits(m[0]))) continue
    return m[0].trim()
  }
  return null
}

/** The reply with every sentence that states a price removed. */
export function cutPricedSentences(reply: string, visitorText = ''): string {
  // A decimal point is not a sentence end: "£0.25 per unit" stays one piece.
  const parts = reply.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+(?=[A-Z"'(])/)
  return parts.filter((s) => !priceIn(s, visitorText)).join(' ').trim()
}

export const PRICE_FALLBACK_ASK = 'Our team will work out your exact price and send it to you as a custom quote. Who should I make the quote out to, and what is the best email to send it to?'
export const PRICE_FALLBACK_HAVE_EMAIL = 'Our team will work out your exact price and send it to you as a custom quote by email. Is there anything else about your order you would like me to pass on to them?'

/**
 * What the visitor is shown in place of a priced reply once the rewrite has
 * failed too: the same reply without its priced sentences when what is left
 * still says something and still asks for something, the fixed line otherwise.
 */
export function withoutPrice(reply: string, visitorText: string, hasEmail: boolean): string {
  const rest = cutPricedSentences(reply, visitorText)
  // Under twelve words the remainder leans on the sentence that was cut ("…send
  // it to?" with no "it" left), so the fixed line reads better.
  if (rest.split(/\s+/).length >= 12 && rest.includes('?') && !priceIn(rest, visitorText)) return rest
  return hasEmail ? PRICE_FALLBACK_HAVE_EMAIL : PRICE_FALLBACK_ASK
}

/**
 * The check as the chat runs it. `rewrite` asks the model once more with
 * PRICE_RETRY_NOTE; it is only called when the first reply states a price.
 */
export async function priceSafe(
  reply: string,
  o: { visitorText: string; hasEmail: boolean; rewrite: () => Promise<string | null> },
): Promise<{ text: string; found: string | null; how: 'clean' | 'rewritten' | 'cut' }> {
  const found = priceIn(reply, o.visitorText)
  if (!found) return { text: reply, found: null, how: 'clean' }
  let second: string | null = null
  try { second = await o.rewrite() } catch { /* the cut below still stands */ }
  if (second && second.trim() && !priceIn(second, o.visitorText)) return { text: second, found, how: 'rewritten' }
  return { text: withoutPrice(reply, o.visitorText, o.hasEmail), found, how: 'cut' }
}
