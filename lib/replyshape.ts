// The website chat reply, cut to chat size before a visitor sees it.
//
// Owner, 16 Dec 2026: "the bot sends big long paragraphs, and the customer says
// one thing while the bot answers something else". An audit of every WizPack
// chat from 7 to 16 Dec found 126 assistant replies: 33 over three sentences
// or 40 words, 30 asking two or three questions at once, 11 of those because
// the email request was glued onto a reply that already asked something, and
// 9 that greeted the visitor a second time. The prompt asks for short replies;
// this file is what makes it a rule, the way lib/botprice.ts makes "no price"
// one:
//
//   shapeReply()   lists and markdown flattened, a repeated "Hi!" dropped,
//                  a sentence the assistant already said dropped, at most ONE
//                  question (a compound "…, and how many?" is cut at the
//                  comma), at most two short statements before it, about 40
//                  words in all.
//   replyIssues()  names what is wrong with a reply, for the nightly review
//                  (lib/chatlearn.ts) and the tests.
//   modelPrompt()  the site prompt without its GREETING: line, which the model
//                  used to copy as its first answer ("Hi! Looking for custom
//                  tube packaging?") after the widget had already greeted.
//
// Pure: no database, no network. `npm run test:replyshape`.

export const MAX_STATEMENTS = 2
export const MAX_WORDS = 40

/** Markdown and lists turned into plain chat text. */
export function flattenMarkdown(text: string): string {
  return String(text ?? '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,!?])/g, '$1$2')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    // A list item becomes a sentence of its own.
    .replace(/^\s*(?:[-*•–]|\d+[.)])\s+(.+?)\s*$/gm, (_m, item: string) => /[.!?:;]$/.test(item) ? item : `${item}.`)
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** Sentences, keeping "0.040" and "e.g." whole. */
export function sentencesOf(text: string): string[] {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
    .split(/(?<=[.!?])\s+(?=["'(“‘]?[A-Z0-9¿¡])/)
    .map((s) => s.trim()).filter(Boolean)
}

const words = (s: string) => s.split(/\s+/).filter(Boolean).length
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9@]+/g, ' ').trim()
const isQuestion = (s: string) => /\?["')”’]*$/.test(s)
// A request written as a statement ("I'd also like your best email.") is a
// second question in disguise.
const REQUEST = /^(?:i'?d (?:also )?(?:like|love|need)|i (?:also )?need|please (?:share|send|tell|let me know|confirm|add)|could you|can you|let me know)\b/i
// Filler that says nothing ("Thanks for the detail.") gives its place to an answer.
const FILLER = /^(?:thanks?(?: you)?(?: so much)?(?: for (?:the|that|your) (?:detail|details|info|information|message|brief))?|great(?: question)?|perfect|got it|sure|no problem|of course|lovely|brilliant|excellent)[.!]?$/i

// "What size do you need, and how many?" -> "What size do you need?"
const COMPOUND = /\s*(?:,|\s[—–-])\s*(?:and|or|plus|also)\s+(?:(?:roughly|also|just|maybe)\s+)?(?:what|what's|whats|how|who|who's|which|when|where|do|does|did|would|will|is|are|can|could|any|should|shall)\b[^?]*\?["')”’]*$/i
// "…? And how many do you need?" handled by keeping one question sentence.
// One exception: "Is 13 inches the diameter or the height, and what is the other
// measurement?" is one question about one thing (lib/onemeasure.ts); cut, it
// left the visitor to be asked for the second side a whole turn later.
const OTHER_SIDE = /\bother (?:measurement|dimension|side)\?["')”’]*$/i
export function singleQuestion(q: string): string {
  if (OTHER_SIDE.test(q)) return q
  const cut = q.replace(COMPOUND, '?')
  return cut.length >= 8 ? cut : q
}

const REGREET = /^(?:hi|hello|hey|hiya|good (?:morning|afternoon|evening))(?:\s+there)?(?:\s+again)?\s*[!,.]*\s*(?:👋\s*)?/i

export interface ShapeOpts {
  /** The assistant has already spoken in this chat (widget greeting counts). */
  notFirst?: boolean
  /** What the assistant said earlier in this chat: a sentence repeated word for word is dropped. */
  earlier?: string[]
  maxStatements?: number
  maxWords?: number
}

/** The reply cut to chat size. `changes` lists what was done, for the logs. */
export function shapeReply(reply: string, o: ShapeOpts = {}): { text: string; changes: string[] } {
  const changes: string[] = []
  const raw = String(reply ?? '').trim()
  if (!raw) return { text: raw, changes }
  let t = flattenMarkdown(raw)
  if (t !== raw.replace(/\s+/g, ' ').trim()) changes.push('flattened')
  if (o.notFirst && REGREET.test(t)) {
    const rest = t.replace(REGREET, '').trim()
    if (rest.length >= 8) { t = rest.charAt(0).toUpperCase() + rest.slice(1); changes.push('re-greeting dropped') }
  }
  const said = new Set((o.earlier ?? []).flatMap((e) => sentencesOf(flattenMarkdown(e))).map(norm).filter((s) => s.length > 12))
  let parts = sentencesOf(t)
  const fresh = parts.filter((s) => !said.has(norm(s)))
  if (fresh.length && fresh.length < parts.length) { parts = fresh; changes.push('repeated sentence dropped') }

  const maxS = o.maxStatements ?? MAX_STATEMENTS
  const maxW = o.maxWords ?? MAX_WORDS
  const qIdx = parts.findIndex(isQuestion)
  const question = qIdx >= 0 ? singleQuestion(parts[qIdx]) : null
  if (qIdx >= 0 && parts.filter(isQuestion).length > 1) changes.push('extra questions dropped')
  if (question && question !== parts[qIdx]) changes.push('compound question cut')
  let statements = parts.map((s, i) => ({ s, i })).filter((x) => !isQuestion(x.s))
  if (question && statements.some((x) => REQUEST.test(x.s))) { statements = statements.filter((x) => !REQUEST.test(x.s)); changes.push('extra request dropped') }
  if (statements.length > 1 && statements.some((x) => FILLER.test(x.s))) {
    const solid = statements.filter((x) => !FILLER.test(x.s))
    if (solid.length) { statements = solid; changes.push('filler dropped') }
  }
  const keep: { s: string; i: number }[] = []
  let budget = maxW - (question ? words(question) : 0)
  for (const x of statements) {
    if (keep.length >= maxS) break
    const w = words(x.s)
    // The first statement always stays: it is the answer.
    if (keep.length && w > budget) break
    keep.push(x); budget -= w
  }
  if (keep.length < statements.length) changes.push('long reply cut')
  if (question) keep.push({ s: question, i: qIdx })
  keep.sort((a, b) => a.i - b.i)
  // A question asked first and then explained reads better with the question last.
  const out = keep.map((x) => x.s).join(' ').replace(/\s{2,}/g, ' ').trim()
  return { text: out || t, changes }
}

/** What is wrong with a reply, by the same rules shapeReply enforces. */
export function replyIssues(reply: string, o: { notFirst?: boolean } = {}): string[] {
  const t = String(reply ?? '')
  const out: string[] = []
  if (/^\s*(?:[-*•]|\d+[.)])\s+/m.test(t) || /\*\*|^#{1,6}\s/m.test(t)) out.push('list or markdown')
  const parts = sentencesOf(flattenMarkdown(t))
  const qs = parts.filter(isQuestion)
  if (qs.length > 1 || qs.some((q) => singleQuestion(q) !== q)) out.push('several questions')
  if (parts.filter((s) => !isQuestion(s)).length > MAX_STATEMENTS || words(t) > MAX_WORDS + 5) out.push('too long')
  if (o.notFirst && REGREET.test(t.trim())) out.push('greeted again')
  return out
}

/** The site prompt as the model should read it: the GREETING: line is the
 *  widget's, and the model copied it as its own first reply. */
export function modelPrompt(sitePrompt: string): string {
  return String(sitePrompt ?? '').replace(/^\s*GREETING:.*(?:\r?\n|$)/im, '').trimStart()
}

/** Remove every sentence that asks the visitor for something (used when the
 *  one email request replaces the model's own question). */
export function withoutQuestions(reply: string): string {
  return sentencesOf(reply).filter((s) => !isQuestion(s)).join(' ').trim()
}
