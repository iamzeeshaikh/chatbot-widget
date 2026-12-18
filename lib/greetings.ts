// The widget's opening sequence for packaging and ZeeDesk sites (ported from
// WizPack lib/greetings.ts, 18 Dec 2026; owner: one greeting is not enough —
// 3-4 lines, worded differently per site).
//
// The widget shows its opener first (the product on the page, else the plain
// hello), then these three, about 20, 45 and 90 seconds after the chat opened
// (`GREETING_DELAYS_MS`), or one at a time in a bubble above the launcher where
// the chat does not open by itself (phones). It stops the moment the visitor
// types or closes the chat and never starts again for that visitor the same
// day (public/widget.js). Every line shown is stored with the conversation when
// the visitor writes (app/api/chat).
//
// WizPack wrote three lines by hand for each of its 34 sites. ZeeOps carries
// about 90 packaging sites, so the lines are built from the site's own product
// (its name: "The Tin Boxes" -> "tin boxes") and the wording is picked per site
// from a small set, so neighbouring sites do not read alike. Rules
// (scripts/greetings.test.ts checks them): never a price, a figure of money, a
// minimum, a number of days or a date; no claim the site might not make (free
// design, free shipping, samples); at most one question per line; spelling that
// reads the same in US and UK English. Sports gets NONE of this.

export const GREETING_DELAYS_MS = [20_000, 45_000, 90_000]

const PRODUCT_WORD = /\b(?:boxes|box|sleeves|bags|mailers|cups|trays|papers?|labels|stickers|tubes|packaging|folders|tags|inserts|envelopes|cartons|neckers|pouches)$/i

/** "The Tin Boxes" -> "tin boxes"; "Shop CBD Boxes" -> "CBD boxes"; a name that names no product -> "packaging". */
export function productNoun(siteName: string | null | undefined): string {
  let n = String(siteName ?? '').trim().replace(/\s+UK$/i, '').replace(/^(?:the|shop|order|buy)\s+/i, '').trim()
  if (!n || !PRODUCT_WORD.test(n)) return 'packaging'
  n = n.split(/\s+/).map((w) => (/^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase())).join(' ')
  return n
}

const OPENERS: ((p: string, are: string) => string)[] = [
  (p: string, are: string) => `Tell me what the ${p} ${are} for, and I will get your custom quote started.`,
  (p: string) => `Have a size and a rough quantity for your ${p}? Type them here and I will take it from there.`,
  (p: string) => `Which ${p} are you looking at? I can help you choose and start a quote.`,
  (p: string) => `What size ${p} do you have in mind? That is all I need to begin.`,
]
const HOOKS = [
  'Even a rough size is enough to start, and you can change it later.',
  'A specialist reviews every request and sends the full details by email.',
  'If you have artwork or a photo of what you need, you can attach it right here.',
  'Not sure of the exact size? Tell me what goes inside and I will help.',
]
const NUDGES = [
  'I am here whenever you are ready. Just type your question.',
  'No rush. Pop your details in here whenever it suits you.',
  'Still browsing? Ask me anything about sizes, materials or printing.',
  'Happy to help when you are ready.',
]

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}

/** The three follow-up lines for a site (same site, same lines, every time). */
export function greetingFollowUps(siteId: string, siteName: string | null | undefined): string[] {
  const p = productNoun(siteName)
  // "the greaseproof paper is for", "the tin boxes are for".
  const are = /s$/i.test(p) ? 'are' : 'is'
  const h = hash(String(siteId))
  const opener = OPENERS[h % OPENERS.length](p, are)
  return [opener, HOOKS[(h >>> 4) % HOOKS.length], NUDGES[(h >>> 8) % NUDGES.length]]
}
