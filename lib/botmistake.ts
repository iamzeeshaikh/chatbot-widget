// A member marks a website-chat assistant reply as a mistake (ported from
// WizPack 18 Dec 2026; owner: when any of us sees the Assistant got a reply
// wrong, mark it and write what it should have said, and the bot follows that
// from then on). Packaging and ZeeDesk: a mark teaches the team whose site the
// chat is on (lib/chatlearn.ts keeps one list per team). Sports has no marks.
//
// The sent message is never edited. A mark is a crm_chat_mistake control row on
// the reserved zeeops-crm site (one session for every mark, the chat's id in
// the body), so it never touches the conversation's own rows, preview or
// counts. Rows are append-only: an edit or removal is a newer row with the same
// mark id, the newest wins on read.
//
// The correction becomes a chat lesson AT ONCE (lib/chatlearn.ts): a model
// turns the bad reply + correction into one short general rule (the fallback is
// the correction itself), it passes the same safety checks as every chat
// lesson plus the no-price check (lib/botprice.ts), and is stored PINNED with
// the marker's name, so the nightly review never drops or rewrites it. A
// rejected lesson keeps the mark and says why. The live chat prompt reads the
// lessons through chatLessonsBlock, cached CHAT_LESSONS_CACHE_MS (a minute).

import { supabase } from './supabase'
import { REMINDER_SITE } from './reminders'
import { llmComplete, CLAUDE_WORK_MODEL } from './llm'
import { priceIn } from './botprice'
import { readChatLessons, writeChatLessons, whyUnsafeChatLesson, capChatLessons } from './chatlearn'
import type { BotLesson, LessonTeam } from './botlearn'
import { siteWorkspace } from './workspaces'

/** Registered in CRM_ROLES (lib/crm.ts). */
export const CHAT_MISTAKE_ROLE = 'crm_chat_mistake'
export const CHAT_MISTAKES_SESSION = 'zeeops-chat-mistakes'

/** The lesson list a chat on this site teaches; null for a site with no chat lessons (sports, unknown). */
export function teamOfSite(siteId: string): LessonTeam | null {
  const ws = siteWorkspace(siteId)
  return ws === 'zeedesk' ? 'zeedesk' : ws === 'packaging' ? 'packaging' : null
}
export const MAX_CORRECTION = 600
export const MAX_MISTAKE_NOTE = 300

export interface ChatMistakeMark {
  id: string
  /** The chat (session id) and its site. */
  chat: string
  site: string
  /** The chat_logs id of the assistant reply, and its exact text. */
  messageId: string
  botText: string
  correction: string
  note?: string
  by: string
  byName: string
  at: string
  /** The lesson it became, or why it did not become one. */
  lessonId?: string
  lesson?: string
  lessonRejected?: string
  /** Whether the lesson is the model's general rule or the correction as typed. */
  lessonFrom?: 'model' | 'correction'
  removed?: boolean
  removedBy?: string
  removedAt?: string
}

export function parseMark(message: string | null | undefined): ChatMistakeMark | null {
  try {
    const o = JSON.parse(String(message ?? ''))
    return o && typeof o.id === 'string' && typeof o.chat === 'string' && typeof o.messageId === 'string' ? (o as ChatMistakeMark) : null
  } catch { return null }
}

/** Fold the rows (oldest first) to the newest version of each mark. */
export function foldMarks(rows: { message: string }[]): ChatMistakeMark[] {
  const by = new Map<string, ChatMistakeMark>()
  for (const r of rows) { const m = parseMark(r.message); if (m) by.set(m.id, m) }
  return [...by.values()]
}

async function storeMark(m: ChatMistakeMark): Promise<void> {
  const { error } = await supabase.from('chat_logs').insert({ site_id: REMINDER_SITE, session_id: CHAT_MISTAKES_SESSION, role: CHAT_MISTAKE_ROLE, message: JSON.stringify(m) })
  if (error) throw new Error(`could not store the mark: ${error.message}`)
}

/** Every live mark, newest first; `chat` narrows to one conversation. */
export async function listMarks(opts: { chat?: string; includeRemoved?: boolean; team?: LessonTeam } = {}): Promise<ChatMistakeMark[]> {
  let q = supabase.from('chat_logs').select('message')
    .eq('site_id', REMINDER_SITE).eq('session_id', CHAT_MISTAKES_SESSION).eq('role', CHAT_MISTAKE_ROLE)
  // The chat id sits in the JSON; a LIKE on it keeps one chat's read small.
  if (opts.chat) q = q.like('message', `%"chat":${JSON.stringify(opts.chat).replace(/[%_]/g, (c) => `\\${c}`)}%`)
  const { data, error } = await q.order('created_at', { ascending: true }).limit(1000)
  if (error) throw new Error(error.message)
  return foldMarks(data ?? [])
    .filter((m) => (!opts.chat || m.chat === opts.chat) && (opts.includeRemoved || !m.removed) && (!opts.team || teamOfSite(m.site) === opts.team))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

const clip = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

const PHRASE_SYSTEM = `You coach the website chat assistant of a custom packaging company. A team member marked one of the assistant's replies as a mistake and wrote what it should have said or done. Turn that into ONE lesson for the assistant: a general instruction it can follow in every future chat.

Rules for the lesson:
- One sentence, at most 30 words, an instruction ("When a visitor ..., ...").
- General: no names, emails, phone numbers, company or site names, order numbers or dates.
- Never a price, cost, range, discount, free sample, delivery time or guarantee, and never tell the assistant to give or hint at one.
- Never tell the assistant it cannot see files or to ask for a file to be described: the team receives every file.
- Keep the team member's meaning; do not add facts they did not give.
- If what they wrote asks the assistant to state a price, a figure, a discount or a delivery time, return {"lesson":""}.
Return JSON only: {"lesson":"..."}`

/** The model's general rule from a bad reply + correction; '' when it fails. */
export async function phraseLesson(i: { visitor: string; botText: string; correction: string; note?: string }): Promise<string> {
  const user = [
    i.visitor ? `THE VISITOR HAD WRITTEN:\n${i.visitor}` : '',
    `THE ASSISTANT REPLIED (marked as a mistake):\n${i.botText}`,
    `WHAT IT SHOULD HAVE SAID OR DONE (team member):\n${i.correction}`,
    i.note ? `TEAM MEMBER'S NOTE:\n${i.note}` : '',
  ].filter(Boolean).join('\n\n').slice(0, 6000)
  try {
    const r = await llmComplete({ feature: 'chatmistake', cache: 'off', system: PHRASE_SYSTEM, messages: [{ role: 'user', content: user }], maxTokens: 400, anthropicMaxTokens: 400, model: CLAUDE_WORK_MODEL, timeoutMs: 30000, noFallback: true })
    if (r.error || !r.text.trim()) { console.warn('[bot-mistake] the model did not answer; using the correction'); return '' }
    const out = lessonFromAnswer(r.text)
    if (!out) console.warn(`[bot-mistake] could not read the model's lesson: ${r.text.slice(0, 300)}`)
    return out
  } catch (e) { console.warn(`[bot-mistake] phrasing failed: ${e instanceof Error ? e.message : 'error'}`); return '' }
}

/** The lesson out of the model's answer: JSON, or a JSON-ish line with an
 *  unescaped quote inside, or a bare sentence. '' when nothing usable. */
export function lessonFromAnswer(text: string): string {
  const t = text.replace(/```(?:json)?/gi, '').trim()
  const m = t.match(/\{[\s\S]*\}/)
  if (m) {
    try { const o = JSON.parse(m[0]); if (typeof o?.lesson === 'string') return clip(o.lesson, 260) } catch { /* below */ }
    const loose = m[0].match(/"lesson"\s*:\s*"([\s\S]*)"\s*\}\s*$/)
    if (loose) return clip(loose[1].replace(/\\"/g, '"'), 260)
    return ''
  }
  return t.length > 10 && t.length < 400 && !t.includes('\n') ? clip(t.replace(/^lesson:\s*/i, ''), 260) : ''
}

/** Why a lesson text may not be used (the chat-lesson checks + no price); null when safe. */
export function whyRejectLesson(text: string): string | null {
  if (text.length < 8) return 'the correction is too short to make a lesson from'
  if (priceIn(text)) return 'it carries a price, and no lesson may carry a price'
  return whyUnsafeChatLesson(text)
}

/** A correction that asks for a price is never turned into a lesson, not even
 *  a reworded one: the model would only guess at what else was meant. */
export function correctionPriceProblem(correction: string): string | null {
  if (priceIn(correction)) return 'the correction carries a price, and the assistant never states a price'
  if (/\b(?:give|gave|given|giving|state|stated|share|shared|quote|quoted|mention|mentioned|tell|told|say|said)\b[^.]{0,40}\b(?:price|prices|pricing|cost|costs|rate|rates|ballpark|estimate)\b/i.test(correction) && !/\b(?:never|not|don'?t|no|without)\b/i.test(correction)) return 'the correction asks the assistant to give a price, and the assistant never states a price'
  const why = whyUnsafeChatLesson(correction)
  return why && /price/.test(why) ? why.replace(/^it /, 'the correction ') : null
}

/** Pick the lesson: the model's rule, else the correction itself. */
export function chooseLesson(phrased: string, correction: string): { text: string; rejected?: string; from?: 'model' | 'correction' } {
  const candidates = [phrased, clip(correction, 260)].filter((t) => t.length > 0)
  let firstWhy: string | null = null
  for (const t of candidates) {
    const why = whyRejectLesson(t)
    if (!why) return { text: t, from: t === phrased ? 'model' : 'correction' }
    if (t === phrased) console.warn(`[bot-mistake] the model's lesson was refused (${why}): ${t}`)
    firstWhy ??= why
  }
  return { text: candidates[0] ?? '', rejected: firstWhy ?? 'no lesson could be made from it' }
}

/** Add the lesson, pinned, at the front of the chat list (capped, oldest automatic first out). */
export async function addMarkLesson(text: string, mark: Pick<ChatMistakeMark, 'id' | 'by' | 'byName' | 'at' | 'chat'>, team: LessonTeam): Promise<BotLesson> {
  const cur = await readChatLessons(team)
  const lesson: BotLesson = { id: `cm_${Date.now().toString(36)}`, text, from: 'owner', at: mark.at, evidence: `Marked mistake in chat ${mark.chat.slice(0, 40)}`, markId: mark.id, markedBy: mark.by, markedByName: mark.byName }
  const lessons = capChatLessons([lesson, ...cur.lessons.filter((l) => l.text !== text)])
  await writeChatLessons({ ...cur, lessons, at: new Date().toISOString(), by: mark.by }, team)
  return lesson
}

/** Remove the lesson a mark made (if it is still in the list). */
export async function removeMarkLesson(markId: string, by: string, team: LessonTeam): Promise<boolean> {
  const cur = await readChatLessons(team)
  const lessons = cur.lessons.filter((l) => l.markId !== markId)
  if (lessons.length === cur.lessons.length) return false
  await writeChatLessons({ ...cur, lessons, at: new Date().toISOString(), by }, team)
  return true
}

/** Mark an assistant reply. The caller has checked the member may see the chat. */
export async function markMistake(i: {
  chat: string; messageId: string; correction: string; note?: string; by: string; byName: string
}): Promise<{ ok: true; mark: ChatMistakeMark } | { ok: false; status: number; error: string }> {
  const correction = clip(i.correction, MAX_CORRECTION)
  const note = clip(i.note, MAX_MISTAKE_NOTE)
  if (correction.length < 8) return { ok: false, status: 400, error: 'Write what the assistant should have said or done, in a sentence.' }
  const { data: row, error } = await supabase.from('chat_logs').select('id, session_id, site_id, role, message, created_at')
    .eq('id', i.messageId).eq('session_id', i.chat).maybeSingle()
  if (error || !row) return { ok: false, status: 404, error: 'That reply is not in this chat.' }
  if (row.role !== 'assistant') return { ok: false, status: 400, error: 'Only a reply from the assistant can be marked as a mistake.' }
  const team = teamOfSite(String(row.site_id))
  if (!team) return { ok: false, status: 400, error: 'Replies on this site cannot be marked.' }
  const existing = (await listMarks({ chat: i.chat })).find((m) => m.messageId === String(row.id))
  if (existing) return { ok: false, status: 409, error: `${existing.byName} already marked this reply as a mistake.` }
  // What the visitor had said just before, so the lesson fits the situation.
  const { data: before } = await supabase.from('chat_logs').select('message')
    .eq('session_id', i.chat).eq('role', 'user').lte('created_at', row.created_at)
    .order('created_at', { ascending: false }).limit(2)
  const visitor = (before ?? []).reverse().map((r) => clip(r.message, 500)).filter((t) => !t.startsWith('{"__file"') && t !== '(session started)').join('\n')
  const mark: ChatMistakeMark = {
    id: `mk_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    chat: i.chat, site: row.site_id, messageId: String(row.id), botText: String(row.message ?? '').slice(0, 2000),
    correction, ...(note ? { note } : {}), by: i.by, byName: i.byName, at: new Date().toISOString(),
  }
  const priceWhy = correctionPriceProblem(correction)
  const phrased = priceWhy ? '' : await phraseLesson({ visitor, botText: mark.botText.slice(0, 1500), correction, note })
  const pick = priceWhy ? { text: '', rejected: priceWhy } : chooseLesson(phrased, correction)
  if (pick.rejected) {
    mark.lessonRejected = pick.rejected
    mark.lesson = pick.text
  } else {
    mark.lessonFrom = pick.from
    try {
      const l = await addMarkLesson(pick.text, mark, team)
      mark.lessonId = l.id; mark.lesson = l.text
    } catch (e) {
      mark.lessonRejected = `the lesson could not be saved (${e instanceof Error ? e.message : 'error'})`
      mark.lesson = pick.text
    }
  }
  await storeMark(mark)
  return { ok: true, mark }
}

/** Remove a mark (the marker or an admin) and the lesson it made. */
export async function unmarkMistake(id: string, by: string, isAdmin: boolean): Promise<{ ok: true; mark: ChatMistakeMark; lessonRemoved: boolean } | { ok: false; status: number; error: string }> {
  const all = await listMarks({ includeRemoved: true })
  const m = all.find((x) => x.id === id)
  if (!m || m.removed) return { ok: false, status: 404, error: 'That mark is not there any more.' }
  if (!isAdmin && m.by.toLowerCase() !== by.toLowerCase()) return { ok: false, status: 403, error: 'Only the person who marked it, or an admin, can remove the mark.' }
  const team = teamOfSite(m.site)
  const lessonRemoved = team ? await removeMarkLesson(m.id, by, team) : false
  const next: ChatMistakeMark = { ...m, removed: true, removedBy: by, removedAt: new Date().toISOString() }
  await storeMark(next)
  return { ok: true, mark: next, lessonRemoved }
}
