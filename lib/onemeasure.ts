// One measurement, and no word saying which side it is.
//
// "5,000. 13 inches" for a tube: the assistant took 13 inches as the height
// and went on to ask for an email (Bilal, CSR, 17 Dec 2026). A lesson alone did
// not fix it, for two reasons that are both rules in code: the one early
// request for an email takes the reply's single question, and the reply shaper
// cuts "…, and what is the other measurement?" as a second question. So this
// turn is decided here, the way a request for our phone number is
// (lib/handoff.ts): the size question goes first, both halves in one sentence,
// and the email request moves to the next reply.

const UNIT = String.raw`(?:inch(?:es)?|in\.?(?=\s*(?:$|[,;)!?]|\.\s*$))|["”″]|cm\b|centimet(?:er|re)s?|mm\b|millimet(?:er|re)s?|ft\b|feet|foot)`
const MEASURE = new RegExp(String.raw`(?<![\dx×*/.,-])(\d{1,3}(?:[.,]\d{1,2})?)\s?-?\s?${UNIT}`, 'gi')
/** A word that says which side a number is, or a second side: nothing to ask. */
const SIDE = /\b(?:height|high|tall|diamet(?:er|re)|dia\b|radius|width|wide|length|long|depth|deep|thick(?:ness)?|circumference|across|square|cube)\b|(?<![a-wyz])[x×*]\s?\d|\b[lwhd]\s?[:=]?\s?\d|\d\s?[lwhd]\b/i
const PIZZA = /\bpizza\b/i
const MATERIAL_AFTER = /^\s*(?:rigid|paper|board|card|thick|gsm|pt\b|ply|kraft|corrugated|chipboard|greyboard|grayboard|flute|wall)/i
/** What the assistant asked just before: a question about one named side makes the number an answer. */
const ASKED_SIDE = /\b(?:height|tall|diamet(?:er|re)|width|wide|length|long|depth|deep|other measurement|other dimension|which side)\b/i

/**
 * The single measurement the visitor gave without saying which side it is
 * ("13 inches"), or null. `lastAssistant` is what the assistant said just
 * before: when that already asked about a side, the number answers it.
 */
export function loneMeasurement(text: string | null | undefined, lastAssistant?: string | null): string | null {
  const t = String(text ?? '').slice(0, 600)
  if (!t.trim() || SIDE.test(t)) return null
  const found = Array.from(t.matchAll(MEASURE))
  if (found.length !== 1) return null
  if (lastAssistant && ASKED_SIDE.test(lastAssistant)) return null
  // ZeeOps (18 Dec 2026, a week of real chats): a board thickness ("2 mm rigid
  // paperboard") and a pizza box ("9” pizza box", sized by one number) are not
  // a missing side.
  if (PIZZA.test(t)) return null
  const tail = t.slice((found[0].index ?? 0) + found[0][0].length, (found[0].index ?? 0) + found[0][0].length + 24)
  if (MATERIAL_AFTER.test(tail)) return null
  const raw = found[0][0].replace(/\s+/g, ' ').trim()
  const n = found[0][1]
  if (/["”″]$/.test(raw)) return `${n} inches`
  return raw.replace(/\bin\b\.?$/i, 'inches').replace(/-/g, ' ').replace(/\s+/g, ' ')
}

/** Round things are measured across and up; everything else side to side and up. */
const ROUND = /\b(?:tubes?|cylinders?|cylindrical|cones?|candles?|jars?|cans?|canisters?|bottles?|cups?|round|rolls?|lids?)\b/i
export function measureQuestion(measure: string, chatText: string): string {
  const [a, b] = ROUND.test(chatText) ? ['diameter', 'height'] : ['width', 'height']
  return `Is ${measure} the ${a} or the ${b}, and what is the other measurement?`
}

export function measureTurnNote(measure: string): string {
  return `

— RIGHT NOW —
The customer gave one measurement (${measure}) without saying which side it is. Do not assume which side it is. Acknowledge their message in one short sentence, then ask this in ONE sentence, with the two words that fit the product (diameter and height for tubes, cones and other round items; width and height for bags and boxes): "Is ${measure} the diameter or the height, and what is the other measurement?" Ask nothing else in this reply: not for an email, not for a name.`
}

const isQuestion = (s: string) => /\?["')”’]*$/.test(s.trim())
/** Does the reply already ask which side it is AND for the other one? */
export function asksBothSides(reply: string): boolean {
  return String(reply ?? '').split(/(?<=[.!?])\s+/).some((s) => isQuestion(s)
    && /\b(?:height|diamet(?:er|re)|width|length|depth)\b[^?]*\bor\b[^?]*\b(?:height|diamet(?:er|re)|width|length|depth)\b/i.test(s)
    && /\bother (?:measurement|dimension|side|one)\b/i.test(s))
}
/** The reply for a one-measurement turn: its statements, then the one question.
 *  The model's own question is kept when it already asks both things. */
export function withMeasureAsk(reply: string, measure: string, chatText: string): string {
  const parts = String(reply ?? '').trim().split(/(?<=[.!?])\s+/).filter(Boolean)
  const statements = parts.filter((s) => !isQuestion(s)).join(' ').trim()
  const own = parts.find((s) => asksBothSides(s))
  const q = own ?? measureQuestion(measure, chatText)
  return statements ? `${statements} ${q}` : q
}
