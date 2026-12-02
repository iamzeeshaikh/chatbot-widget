// Internal money our own system writes into notes and timelines ("· PayPal
// fee $49.75", "rate 265.98 PKR/USD", production costs in PKR) must never
// reach the model: the reviewer found PayPal fees riding in on paypal-sync's
// "Payment received" note (2 Dec 2026). Notes by system actors are dropped
// outright (lib/askleadops.ts); every remaining note, our own messages and
// task titles are scrubbed here. Used by both Ask ZeeOps contexts.
const COST_RE = /\s*[·|,;-]?\s*\b(?:production|printing|shipping|vendor|material|supplier)?\s*costs?\s*(?:is|was|of|:|=)?\s*(?:US\$|\$|£|€|USD|GBP|Rs\.?|PKR)\s*[\d,]+(?:\.\d+)?/gi
const INTERNAL_MONEY: RegExp[] = [
  COST_RE,
  /\s*[·|,;-]?\s*paypal fee\s*:?\s*[^·\n|]*/gi,
  /\s*[·|,;-]?\s*\bfees?\s*:?\s*(?:US\$|\$|£|€|USD|GBP|Rs\.?|PKR)\s*[\d,]+(?:\.\d+)?/gi,
  /\s*[·|,;-]?\s*\brate\s*:?\s*[\d.,]+\s*(?:PKR|Rs)[^·\n|]*/gi,
  /\b(?:Rs\.?|PKR)\s*[\d,]+(?:\.\d+)?\b/gi,
  /\b[\d,]+(?:\.\d+)?\s*(?:PKR|rupees)\b/gi,
]
// `costs: false` keeps "cost $X" phrases: in an email we SENT, a cost is a
// price the customer was told, which the model needs to answer correctly.
export function stripInternalMoney(text: string, opts: { costs?: boolean } = {}): string {
  let t = String(text ?? '')
  for (const re of INTERNAL_MONEY) { if (opts.costs === false && re === COST_RE) continue; t = t.replace(re, '') }
  return t.replace(/[ \t]{2,}/g, ' ').trim()
}

