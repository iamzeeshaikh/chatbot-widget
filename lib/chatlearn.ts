// The website chat assistant learns from its own mistakes, every night
// (ported from WizPack, 18 Dec 2026; owner: "bot apni ghaltiyon se roz seekhe").
//
// lib/botlearn.ts teaches the EMAIL draft writer from agents' edits; it never
// looked at a chat. This is the chat half, per team (packaging and ZeeDesk each
// keep their own list, like the email lessons): once a night (cron
// /api/crm/bot-learn?part=chat, 21:30 UTC = 02:30 PKT) a model reads the last
// day's real website chats of that team's sites, names the assistant's real
// mistakes with the line each rests on, and turns them into short general
// lessons, merged with the ones already learned (MAX_CHAT_LESSONS). Lessons an
// admin added by hand, and lessons from a reply a member marked as a mistake
// (lib/botmistake.ts), are pinned: kept word for word; the oldest automatic
// lesson goes first at the cap. The lessons are appended to the live chat
// prompt in /api/chat (packaging + ZeeDesk only), BEFORE the no-price rules,
// which always win. Every run, even one that finds nothing, leaves a
// crm_chat_learn row (health watch reads it). Sports is never read or taught.

import { supabase, fetchAllPages, warnIfCapped } from './supabase'
import { REMINDER_SITE } from './reminders'
import { llmComplete, CLAUDE_WORK_MODEL } from './llm'
import { PACKAGING_SITES, ZEEDESK_SITES } from './workspaces'
import { CRM_BOT_LESSONS_ROLE, parseLessons, type BotLesson, type BotLessons, type LessonTeam } from './botlearn'
import { TAGS_ROLE, parseTags } from './visitor'
import { replyIssues } from './replyshape'
import { priceIn } from './botprice'

export const CHAT_LESSONS_SESSION = 'zeeops-chat-lessons'
/** One run record per team per night. Registered in CRM_ROLES (lib/crm.ts). */
export const CHAT_LEARN_ROLE = 'crm_chat_learn'
export const CHAT_LEARN_SESSION = 'zeeops-chat-learn'
const teamSuffix = (team: LessonTeam) => (team === 'zeedesk' ? '-zeedesk' : '')
export const chatLessonsSession = (team: LessonTeam) => CHAT_LESSONS_SESSION + teamSuffix(team)
export const chatLearnSession = (team: LessonTeam) => CHAT_LEARN_SESSION + teamSuffix(team)
/** The sites whose chats a team's assistant learns from. */
export const teamSites = (team: LessonTeam): string[] => (team === 'zeedesk' ? [...ZEEDESK_SITES] : PACKAGING_SITES.filter((s) => !ZEEDESK_SITES.includes(s)))
export const MAX_CHAT_LESSONS = 25

export interface ChatMistake { chat: string; site: string; quote: string; problem: string; better: string; type?: string }
export interface ChatLearnRun { at: string; ok: boolean; why?: string; hours: number; chats: number; mistakes: ChatMistake[]; before: number; after: number; dryRun?: boolean
  /** Replies the rule checks flagged, by kind (too long, several questions, greeted again, list or markdown, price). */
  checks?: Record<string, number>; replies?: number }

export async function readChatLessons(team: LessonTeam): Promise<BotLessons> {
  const { data } = await supabase.from('chat_logs').select('message')
    .eq('session_id', chatLessonsSession(team)).eq('role', CRM_BOT_LESSONS_ROLE)
    .order('created_at', { ascending: false }).limit(1)
  return parseLessons(data?.[0]?.message) ?? { lessons: [], at: '', by: '' }
}

export async function writeChatLessons(l: BotLessons, team: LessonTeam): Promise<void> {
  const { error } = await supabase.from('chat_logs').insert({ site_id: REMINDER_SITE, session_id: chatLessonsSession(team), role: CRM_BOT_LESSONS_ROLE, message: JSON.stringify(l) })
  if (error) throw new Error(`could not save the chat lessons: ${error.message}`)
  cache.delete(team)
}

export async function lastChatLearnRuns(team: LessonTeam, n = 7): Promise<ChatLearnRun[]> {
  const { data } = await supabase.from('chat_logs').select('message')
    .eq('session_id', chatLearnSession(team)).eq('role', CHAT_LEARN_ROLE)
    .order('created_at', { ascending: false }).limit(n)
  const out: ChatLearnRun[] = []
  for (const r of data ?? []) { try { out.push(JSON.parse(r.message) as ChatLearnRun) } catch { /* skip */ } }
  return out
}

/** A lesson may never carry a price, a discount, a promise or a fact the
 *  assistant cannot know; the hard rules in the prompt say the same. */
export function unsafeChatLesson(text: string): boolean {
  return whyUnsafeChatLesson(text) !== null
}

/** Why a lesson may not be used, in words a member reads; null when it is safe. */
export function whyUnsafeChatLesson(text: string): string | null {
  // A lesson that tells the assistant to give a figure, or one that undoes a
  // rule: "acknowledge you can't view the file and ask them to describe it"
  // was learned on 16 Dec 2026, but the team receives every file.
  if (/\b(?:give|state|share|quote|mention|tell)\b[^.]{0,40}\b(?:price|pricing|cost|rate|ballpark|estimate)\b/i.test(text) && !/\b(?:never|not|don'?t|no)\b/i.test(text)) return 'it tells the assistant to give a price or an estimate, and the assistant never states a price'
  if (/\b(?:can'?t|cannot|unable to|not able to)\s+(?:view|see|open|read)\b|\bdescribe\b[^.]{0,30}\b(?:file|image|logo|attachment|picture|photo)\b/i.test(text)) return 'it says the assistant cannot see files, but the team receives every file sent in the chat'
  if (/\b(?:greet|say (?:hi|hello))\b[^.]{0,30}\b(?:again|every)\b/i.test(text)) return 'it tells the assistant to greet the visitor again'
  if (/[$€£]\s?\d|\d\s?(usd|gbp|aud|eur|dollars?|pounds?)\b|\bper (unit|piece|box)\b|\bstarting (from|at)\b/i.test(text)) return 'it carries a price, and no lesson may carry a price'
  if (/\bdiscount|\bfree sample|\bcheap(er|est)?\b/i.test(text)) return 'it mentions a discount, a free sample or a cheap price, which only the agents may offer'
  if (/\bguarantee|\bwithin \d+ (business )?days\b/i.test(text)) return 'it promises a delivery time or a guarantee, which only the agents may give'
  if (/another (supplier|company|vendor)|elsewhere/i.test(text)) return 'it sends the visitor to another supplier'
  return null
}

/** Lessons a person gave (added by hand, or from a marked mistake) are pinned:
 *  the nightly review never drops or rewrites them. */
export const pinnedChatLesson = (l: BotLesson) => l.from === 'owner' || !!l.markId

/** Keep at most MAX_CHAT_LESSONS: every pinned lesson, then the automatic ones;
 *  when over the cap the OLDEST automatic lesson goes first. Order is kept. */
export function capChatLessons(lessons: BotLesson[], max = MAX_CHAT_LESSONS): BotLesson[] {
  const auto = lessons.filter((l) => !pinnedChatLesson(l))
  let over = lessons.length - max
  if (over <= 0) return lessons
  const drop = new Set(auto.slice().sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0)).slice(0, over).map((l) => l.id))
  over -= drop.size
  const kept = lessons.filter((l) => !drop.has(l.id))
  // Only pinned lessons left and still over: the newest pinned stay.
  return over > 0 ? kept.slice().sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0)).slice(0, max) : kept
}

const cache = new Map<LessonTeam, { at: number; text: string }>()
/** How long one server instance keeps the lessons block. A write clears it on
 *  the instance that wrote; every other instance picks a new lesson up within
 *  this time (a marked mistake reaches every chat within a minute). */
export const CHAT_LESSONS_CACHE_MS = 60_000
/** The lessons as a block for the chat prompt (cached CHAT_LESSONS_CACHE_MS). Never throws. */
export async function chatLessonsBlock(team: LessonTeam): Promise<string> {
  const hit = cache.get(team)
  if (hit && Date.now() - hit.at < CHAT_LESSONS_CACHE_MS) return hit.text
  let text = ''
  try {
    const l = await readChatLessons(team)
    const keep = l.lessons.filter((x) => !unsafeChatLesson(x.text))
    if (keep.length) text = `\n\nLESSONS FROM REVIEWING YOUR PAST CHATS (follow them; every rule after this block still wins, above all: never state a price):\n${keep.map((x) => `- ${x.text}`).join('\n')}`
  } catch { text = '' }
  cache.set(team, { at: Date.now(), text })
  return text
}

/** A file the visitor or an agent sent is a JSON row; the model reads it as one line. */
function fileLine(m: string): string | null {
  if (!m.startsWith('{"__file"')) return null
  try { const o = JSON.parse(m).__file; return `[sent a file: ${String(o?.name ?? 'file').slice(0, 80)}${o?.mime ? `, ${String(o.mime).slice(0, 40)}` : ''}]` } catch { return '[sent a file]' }
}

type Row = { session_id: string; site_id: string; role: string; message: string; created_at: string }
interface ChatDoc { session: string; site: string; lines: string[] }

/** The window's real chats: a visitor line and an assistant line at least,
 *  test chats and form records left out. */
export async function gatherChats(team: LessonTeam, hours: number, endMs = Date.now()): Promise<ChatDoc[]> {
  const since = new Date(endMs - hours * 3600_000).toISOString()
  const until = new Date(endMs).toISOString()
  const rows = await fetchAllPages<Row>(() => supabase.from('chat_logs').select('session_id, site_id, role, message, created_at')
    .in('site_id', teamSites(team)).in('role', ['user', 'assistant', 'admin', TAGS_ROLE])
    .gte('created_at', since).lte('created_at', until)
    .order('created_at', { ascending: true }).order('id', { ascending: true }), 20000)
  warnIfCapped('chat-learn rows', rows.length, 20000)
  const by = new Map<string, Row[]>()
  for (const r of rows) {
    if (r.session_id.startsWith('quote-') || r.session_id.startsWith('test-ignore')) continue
    const l = by.get(r.session_id) ?? []; l.push(r); by.set(r.session_id, l)
  }
  const out: ChatDoc[] = []
  for (const [session, list] of by) {
    const tags = list.filter((r) => r.role === TAGS_ROLE)
    if (tags.length && (parseTags(tags[tags.length - 1].message) ?? []).some((t) => t.toLowerCase() === 'test')) continue
    const msgs = list.filter((r) => r.role === 'user' || r.role === 'assistant' || r.role === 'admin')
      .filter((r) => r.message !== '(session started)')
    if (!msgs.some((r) => r.role === 'user') || !msgs.some((r) => r.role === 'assistant')) continue
    const who = (r: Row) => (r.role === 'user' ? 'VISITOR' : r.role === 'admin' ? 'AGENT' : 'ASSISTANT')
    out.push({ session, site: list[0].site_id,
      lines: msgs.map((r) => `${who(r)}: ${fileLine(r.message) ?? r.message.replace(/\s+/g, ' ').trim().slice(0, 700)}`) })
  }
  return out.slice(-40)
}

const LEARN_SYSTEM = `You coach the website chat assistant of a custom packaging company (boxes, tubes, cups, sleeves, wax paper, mailers, bags). You are shown real chats from one day, the facts each site gives the assistant, and what the automatic checks already flagged. Find the ASSISTANT's real mistakes and turn them into lessons so it does better tomorrow.

The chat starts with the website's own greeting lines (the first ASSISTANT lines, before the visitor's first message). The visitor saw them; a short "yes" or "hello" answers them.

Return JSON only:
{"mistakes":[{"chat":"C1","type":"off-topic","quote":"the assistant's exact words, copied","problem":"what went wrong","better":"what it should have done"}],
 "lessons":[{"text":"...","evidence":"C1, C4"}]}

Mistake types (use these words in "type"):
- too-long: more than two short sentences, a paragraph, a recap of the order, a list or bold text. The house rule is one or two short sentences and one question.
- off-topic: did not answer what the visitor's LAST message asked, answered a different question, gave a generic pitch, or replaced their question with a request for details or an email.
- several-questions: two or more questions in one reply, including two joined with "and".
- repeated: asked again for something the visitor already gave or answered, repeated its greeting or its own earlier words, looped.
- wrong-name: the wrong site, company or product name.
- price: any price, per-unit or "starting from" figure, range or discount (the hard rule says never).
- email-late: the visitor wanted a quote and the assistant asked for the email late, more than once in a row, or not at all.
- handoff: claimed a person is present or coming at once, or did not take a contact detail when the visitor wanted to be contacted.
- language: misunderstood Urdu or Roman Urdu, or answered in a different language than the visitor used.
- other: anything else a good salesperson would not have done (invented a fact, wrongly said files cannot be sent, questioned a complete email address, pushed before helping).
Quote the assistant's words exactly. Not a mistake: refusing to state a price, saying the team confirms details on the custom quote, asking for contact details once.

Lessons:
- One sentence each, at most 30 words, an instruction to the assistant ("When a visitor gives only the inner size of a tube, ask for the length too.").
- Cover the most frequent mistake types first, above all too-long and off-topic replies.
- General: no names, emails, phone numbers, company names, order numbers or dates.
- Never about prices, discounts, delivery times, samples or any fact or figure; those come only from the site facts and the agents. A lesson may never tell the assistant to give, estimate or hint at a price.
- Never tell the assistant to say it cannot see files or to ask for a file to be described: the team receives every file sent in the chat.
- Merge with the EXISTING lessons: keep the ones still right word for word, improve near-duplicates, drop ones today's chats show are wrong. At most ${MAX_CHAT_LESSONS} lessons, most useful first.
- If the chats show no real mistake, return the existing lessons unchanged and an empty mistakes list.`

/** The rule checks over every assistant reply a visitor saw (the widget's
 *  greeting lines before the first visitor message are not replies). */
export function ruleChecks(chats: { lines: string[] }[]): { counts: Record<string, number>; replies: number; perChat: string[][] } {
  const counts: Record<string, number> = {}
  let replies = 0
  const perChat = chats.map((c) => {
    const notes: string[] = []
    let seenVisitor = false
    for (const l of c.lines) {
      if (l.startsWith('VISITOR: ')) { seenVisitor = true; continue }
      if (!l.startsWith('ASSISTANT: ') || !seenVisitor) continue
      const text = l.slice('ASSISTANT: '.length)
      replies++
      const issues = replyIssues(text, { notFirst: true })
      if (priceIn(text)) issues.push('price')
      for (const i of issues) { counts[i] = (counts[i] ?? 0) + 1; notes.push(`${i}: "${text.slice(0, 120)}"`) }
    }
    return notes
  })
  return { counts, replies, perChat }
}

/** One pass: read the window's chats, find mistakes, merge lessons, store. */
export async function learnFromChats(team: LessonTeam, opts: { hours?: number; endMs?: number; dryRun?: boolean } = {}): Promise<ChatLearnRun & { lessons?: BotLesson[]; team: LessonTeam }> {
  const hours = opts.hours ?? 26
  const at = new Date().toISOString()
  const current = await readChatLessons(team)
  const run: ChatLearnRun & { team: LessonTeam } = { at, ok: true, hours, chats: 0, mistakes: [], team, before: current.lessons.length, after: current.lessons.length, ...(opts.dryRun ? { dryRun: true } : {}) }
  const log = async (r: ChatLearnRun) => { if (!opts.dryRun) await supabase.from('chat_logs').insert({ site_id: REMINDER_SITE, session_id: chatLearnSession(team), role: CHAT_LEARN_ROLE, message: JSON.stringify(r) }) }
  try {
    const chats = await gatherChats(team, hours, opts.endMs)
    run.chats = chats.length
    if (!chats.length) { run.why = 'no chats with an assistant reply in the window'; await log(run); return run }
    const sites = [...new Set(chats.map((c) => c.site))]
    const { data: siteRows } = await supabase.from('sites').select('site_id, name, system_prompt').in('site_id', sites)
    const facts = (siteRows ?? []).map((s) => `SITE ${s.site_id} (${s.name}) FACTS:\n${String(s.system_prompt ?? '').slice(0, 2500)}`).join('\n\n')
    const checks = ruleChecks(chats)
    run.checks = checks.counts; run.replies = checks.replies
    const flagged = checks.perChat.map((n, i) => (n.length ? `C${i + 1}: ${n.slice(0, 6).join(' | ')}` : '')).filter(Boolean)
    const user = [
      'EXISTING LESSONS:', JSON.stringify(current.lessons.map((l) => ({ text: l.text, from: l.from }))), '',
      facts, '',
      `AUTOMATIC CHECKS (${checks.replies} replies; ${Object.entries(checks.counts).map(([k, v]) => `${k} ${v}`).join(', ') || 'nothing flagged'}):`,
      ...flagged, '',
      `TODAY'S CHATS (${chats.length}):`,
      ...chats.map((c, i) => `C${i + 1} (site ${c.site}):\n${c.lines.join('\n').slice(0, 3500)}`),
    ].join('\n').slice(0, 90000)
    const r = await llmComplete({ feature: 'chatlearn', cache: 'off', system: LEARN_SYSTEM, messages: [{ role: 'user', content: user }], maxTokens: 12000, anthropicMaxTokens: 12000, model: CLAUDE_WORK_MODEL, timeoutMs: 240000, noFallback: true })
    if (r.error || !r.text.trim()) { run.ok = false; run.why = 'the model did not answer'; await log(run); return run }
    const m = r.text.match(/\{[\s\S]*\}/)
    let parsed: { mistakes?: { chat?: string; type?: string; quote?: string; problem?: string; better?: string }[]; lessons?: { text?: string; evidence?: string }[] } = {}
    try { parsed = m ? JSON.parse(m[0]) : {} } catch { parsed = {} }
    if (!Array.isArray(parsed.lessons)) { run.ok = false; run.why = `could not read the model's answer: ${r.text.slice(0, 200)}`; await log(run); return run }
    const clip = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
    // A mistake must quote a line the assistant really wrote in that chat.
    run.mistakes = (parsed.mistakes ?? []).flatMap((x) => {
      const idx = Number(String(x.chat ?? '').replace(/\D/g, '')) - 1
      const c = chats[idx]
      const quote = clip(x.quote, 300)
      if (!c || quote.length < 6) return []
      const said = c.lines.filter((l) => l.startsWith('ASSISTANT: ')).join(' ').toLowerCase()
      if (!said.includes(quote.toLowerCase().slice(0, 60))) return []
      return [{ chat: c.session, site: c.site, quote, problem: clip(x.problem, 240), better: clip(x.better, 240), ...(x.type ? { type: clip(x.type, 30) } : {}) }]
    }).slice(0, 40)
    // Pinned: added by hand, or from a mistake a member marked (lib/botmistake.ts).
    const owner = current.lessons.filter(pinnedChatLesson)
    const learned: BotLesson[] = (parsed.lessons ?? [])
      .map((l) => clip(l.text, 260))
      .filter((t) => t.length > 10 && !unsafeChatLesson(t) && !owner.some((o) => o.text === t))
      .map((text, i) => current.lessons.find((x) => x.text === text)
        ?? { id: `cl_${Date.now().toString(36)}_${i}`, text, from: 'human' as const, at, evidence: clip((parsed.lessons ?? []).find((l) => clip(l.text, 260) === text)?.evidence, 120) || undefined })
    const merged = capChatLessons([...owner, ...learned.filter((l) => !pinnedChatLesson(l))])
    run.after = merged.length
    if (!run.mistakes.length && !Object.keys(run.checks ?? {}).length && !learned.some((l) => !current.lessons.some((c) => c.id === l.id))) run.why = 'no new mistake found'
    if (!opts.dryRun && merged.length) await writeChatLessons({ lessons: merged, at, by: 'zeeops-chat-learn' }, team)
    await log(run)
    return { ...run, lessons: merged }
  } catch (e) {
    run.ok = false; run.why = e instanceof Error ? e.message : 'failed'
    await log(run).catch(() => {})
    return run
  }
}
