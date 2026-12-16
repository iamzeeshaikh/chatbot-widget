// WHICH MODEL ANSWERS — one place, so the rest of the app never names a vendor.
//
// The bot ran on Groq's free tier, and that tier is how it once broke in the
// worst possible way: Groq retired the pinned model id without notice, the 404
// was swallowed, and every visitor on every site got "I'm having trouble
// responding right now" for an unknown length of time. Nothing alerted, because
// from the app's side a model that no longer exists looks exactly like a model
// having a bad minute.
//
// So the arrangement here is deliberate:
//
//   • ANTHROPIC_API_KEY set  → Claude answers. That is the paid, primary model.
//   • Claude errors or times out → Groq answers that one request, and the
//     failure is logged loudly. A slower reply beats an apology string.
//   • No ANTHROPIC_API_KEY   → Groq answers, exactly as before. Adding the key
//     is the whole switch-over; removing it is the whole way back.
//
// Anthropic is called over plain HTTP rather than through its SDK: the request
// is a dozen lines, and a dependency that moves on its own schedule is the
// thing that broke this before.
import Groq from 'groq-sdk'

export type LlmMessage = { role: 'user' | 'assistant'; content: string }

export interface LlmResult {
  text: string
  /** Which provider actually answered — logged, and shown on the admin check. */
  provider: 'anthropic' | 'groq' | 'none'
  model: string
  /** True when NOTHING answered: the caller shows its own apology string. */
  error: boolean
  /** Set when the primary failed and the fallback was used. */
  fellBack?: string
}

// Haiku for the chat bubble: a visitor watching a typing dot notices a second,
// and the widget's answers are short by design. The heavier work (quotes,
// follow-up drafts, reading documents) belongs on Sonnet and will pass
// `model` explicitly rather than changing this default.
export const CLAUDE_CHAT_MODEL = process.env.ANTHROPIC_CHAT_MODEL || 'claude-haiku-4-5-20251001'
export const CLAUDE_WORK_MODEL = process.env.ANTHROPIC_WORK_MODEL || 'claude-sonnet-5'

const GROQ_MODEL = 'openai/gpt-oss-120b'

let _groq: Groq | null = null
function getGroq(): Groq {
  if (!_groq) _groq = new Groq({ apiKey: process.env.GROQ_API_KEY! })
  return _groq
}

export function anthropicReady(): boolean {
  return !!process.env.ANTHROPIC_API_KEY
}

/** What is actually answering right now — for the admin check, not for logic. */
export function llmStatus(): { primary: 'anthropic' | 'groq'; chatModel: string; fallback: string | null } {
  return anthropicReady()
    ? { primary: 'anthropic', chatModel: CLAUDE_CHAT_MODEL, fallback: process.env.GROQ_API_KEY ? GROQ_MODEL : null }
    : { primary: 'groq', chatModel: GROQ_MODEL, fallback: null }
}

interface CompleteOpts {
  system: string
  messages: LlmMessage[]
  maxTokens: number
  temperature?: number
  /** Override the Claude model — CLAUDE_WORK_MODEL for anything that thinks. */
  model?: string
  /** Hard stop, so a hanging provider cannot hold a visitor's reply open. */
  timeoutMs?: number
  /**
   * A LOWER ceiling for Claude, and the reason the two differ.
   *
   * `maxTokens` has to be generous for Groq because gpt-oss is a reasoning
   * model: its thinking is billed against the ceiling although the visitor
   * never sees it, so a 45-word answer needs hundreds of tokens of headroom.
   * Claude spends none of that, so the same number lets it write six times
   * what was asked for. The prompt asks for at most 45 words; this makes that
   * a limit rather than a request.
   */
  anthropicMaxTokens?: number
  /** Claude 5 effort (output_config.effort). Omitted = the model's default. */
  effort?: 'low' | 'medium' | 'high'
  /**
   * Claude-only message list WITH content blocks (images, PDFs, a cached text
   * block), used instead of `messages` on the Anthropic path. `messages` stays
   * plain strings because Groq cannot take blocks: a caller that sets this
   * must also set `noFallback`, and the Groq path never reads it (Ask ZeeOps,
   * lib/askopsload.ts, is the one caller).
   */
  anthropicMessages?: { role: 'user' | 'assistant'; content: string | Record<string, unknown>[] }[]
  /**
   * Ask the API to re-run a policy-declined request on another Claude model
   * inside the same call (server-side fallback, beta). Still Claude, so it is
   * compatible with `noFallback`. Opt-in per caller.
   */
  serverFallback?: boolean
  /**
   * Claude or nothing. The WhatsApp assistant writes straight to customers
   * under rules a different model was never tested against, so for it a
   * failure must mean silence (an agent answers), never a Groq answer.
   */
  noFallback?: boolean
  /**
   * Prompt caching (16 Dec 2026), to cut the Claude bill without changing a
   * word of what the model reads. Caching is a PREFIX match: Anthropic keeps
   * the processed prompt for 5 minutes and a later request that starts with
   * the very same bytes pays 0.1x for that part (the first write pays 1.25x).
   *
   *   'system'  (default) - the system prompt is marked. Pays off whenever the
   *             same system prompt is sent twice within 5 minutes.
   *   'history' - the system prompt AND the newest message are marked, so the
   *             next turn of the same conversation reads everything before
   *             its own new message from cache (the website chat).
   *   'off'     - nothing marked: a one-off call (a daily review, a system
   *             prompt written for one lead) would only pay the 1.25x write.
   *
   * The text sent is identical in every mode: a marker is not content, and a
   * string is sent as the same single text block. Groq never sees any of it.
   * A prompt shorter than the model's minimum (512 tokens on Claude 5, 4096 on
   * Haiku 4.5) is simply not cached; the API neither errors nor charges more.
   */
  cache?: 'system' | 'history' | 'off'
  /** Which feature made the call. Logged with the token usage ([llm-usage]). */
  feature?: string
}

const EPHEMERAL = { type: 'ephemeral' } as const

type AnthropicMessage = { role: 'user' | 'assistant'; content: string | Record<string, unknown>[] }

/**
 * The same messages, with a cache marker on the newest one. A string becomes
 * the one text block it already was on the wire; a block list gets the marker
 * on its last block. An empty message is left alone (a marker on an empty
 * text block is a 400).
 */
function markNewest(messages: AnthropicMessage[]): AnthropicMessage[] {
  if (!messages.length) return messages
  const out = messages.slice()
  const last = out[out.length - 1]
  if (typeof last.content === 'string') {
    if (!last.content) return messages
    out[out.length - 1] = { role: last.role, content: [{ type: 'text', text: last.content, cache_control: EPHEMERAL }] }
  } else if (last.content.length) {
    const blocks = last.content.slice()
    blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: EPHEMERAL }
    out[out.length - 1] = { role: last.role, content: blocks }
  }
  return out
}

/** Already-marked blocks in a caller's own message list (Ask uses one). */
function countMarks(messages: AnthropicMessage[]): number {
  let n = 0
  for (const m of messages) if (Array.isArray(m.content)) for (const b of m.content) if (b && (b as { cache_control?: unknown }).cache_control) n++
  return n
}

type AnthropicUsage = {
  input_tokens?: number; output_tokens?: number
  cache_creation_input_tokens?: number; cache_read_input_tokens?: number
}

/**
 * One line per Claude call, so the bill can be checked from the runtime logs:
 *   [llm-usage] feature=chat-reply model=claude-haiku-5-5 in=212 out=88 cache_write=95 cache_read=2410 cached=88%
 * `in` is the uncached input; `cached` is the share of ALL input served from cache.
 * Console only on purpose: the app keeps its internal state as chat_logs rows,
 * and a row there could surface in a chat list; this must never show anywhere.
 */
function logUsage(feature: string, model: string, u: AnthropicUsage | undefined): void {
  const inT = Number(u?.input_tokens ?? 0)
  const out = Number(u?.output_tokens ?? 0)
  const cw = Number(u?.cache_creation_input_tokens ?? 0)
  const cr = Number(u?.cache_read_input_tokens ?? 0)
  const total = inT + cw + cr
  const pct = total ? Math.round((cr / total) * 100) : 0
  console.log(`[llm-usage] feature=${feature} model=${model} in=${inT} out=${out} cache_write=${cw} cache_read=${cr} cached=${pct}%`)
}

async function callAnthropic(o: CompleteOpts): Promise<{ text: string; model: string; stopReason: string }> {
  const model = o.model || CLAUDE_CHAT_MODEL
  const cache = o.cache ?? 'system'
  // The system prompt goes as the one text block a string already is, with
  // the marker on it. Nothing volatile may sit in it for this to pay: callers
  // put the time, ids and per-request facts in the user turn.
  const system = cache !== 'off' && o.system
    ? [{ type: 'text', text: o.system, cache_control: EPHEMERAL }]
    : o.system
  let messages: AnthropicMessage[] = o.anthropicMessages ?? o.messages
  // At most 4 markers per request: the system one, plus the newest message
  // only while the caller's own blocks leave room for it.
  if (cache === 'history' && countMarks(messages) < 3) messages = markNewest(messages)
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY!,
      'anthropic-version': '2023-06-01',
      ...(o.serverFallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
    },
    body: JSON.stringify({
      model,
      max_tokens: o.anthropicMaxTokens ?? o.maxTokens,
      // Claude 5 models reject `temperature` outright ("deprecated for this
      // model", 400) — which silently sent every CLAUDE_WORK_MODEL call to the
      // Haiku/Groq fallback until 2026-10-15. Only older models get one.
      ...(/-5(-|$)/.test(model) ? {} : { temperature: o.temperature ?? 0.7 }),
      ...(o.effort ? { output_config: { effort: o.effort } } : {}),
      system,
      messages,
      ...(o.serverFallback ? { fallbacks: 'default' } : {}),
    }),
    signal: AbortSignal.timeout(o.timeoutMs ?? 20000),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Anthropic ${res.status}: ${body.slice(0, 300)}`)
  }
  const j = await res.json()
  const text = (Array.isArray(j?.content) ? j.content : [])
    .filter((p: { type?: string }) => p?.type === 'text')
    .map((p: { text?: string }) => p.text ?? '')
    .join('')
  logUsage(o.feature || 'unlabelled', String(j?.model || model), j?.usage)
  return { text, model, stopReason: String(j?.stop_reason ?? '') }
}

async function callGroq(o: CompleteOpts): Promise<{ text: string; model: string; stopReason: string }> {
  const completion = await getGroq().chat.completions.create({
    model: GROQ_MODEL,
    messages: [{ role: 'system', content: o.system }, ...o.messages],
    temperature: o.temperature ?? 0.7,
    max_tokens: o.maxTokens,
    reasoning_effort: 'low',
  })
  const choice = completion.choices[0]
  const u = completion.usage
  console.log(`[llm-usage] feature=${o.feature || 'unlabelled'} model=${GROQ_MODEL} in=${u?.prompt_tokens ?? 0} out=${u?.completion_tokens ?? 0} cache_write=0 cache_read=0 cached=0%`)
  return {
    text: choice?.message?.content ?? '',
    model: GROQ_MODEL,
    stopReason: String(choice?.finish_reason ?? ''),
  }
}

/**
 * One completion, from whichever provider is configured and working.
 *
 * `stopReason` is returned raw because the two vendors name the same thing
 * differently — Anthropic says `max_tokens`, Groq says `length` — and the
 * caller that trims a cut-off sentence needs to know which happened.
 */
export async function llmComplete(o: CompleteOpts): Promise<LlmResult & { stopReason: string }> {
  if (o.noFallback && !anthropicReady()) {
    return { text: '', provider: 'none', model: o.model || CLAUDE_CHAT_MODEL, error: true, stopReason: '' }
  }
  if (anthropicReady()) {
    try {
      const r = await callAnthropic(o)
      return { ...r, provider: 'anthropic', error: false }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      // LOUD on purpose. The silent version of this line is what let a dead
      // model run for days.
      console.error(`[llm] Claude FAILED (${o.model || CLAUDE_CHAT_MODEL}): ${msg}`)
      if (o.noFallback || !process.env.GROQ_API_KEY) {
        return { text: '', provider: 'none', model: o.model || CLAUDE_CHAT_MODEL, error: true, stopReason: '' }
      }
      try {
        const r = await callGroq(o)
        console.warn('[llm] answered from the Groq fallback instead')
        return { ...r, provider: 'groq', error: false, fellBack: msg }
      } catch (err2) {
        console.error(`[llm] Groq fallback FAILED too: ${err2 instanceof Error ? err2.message : String(err2)}`)
        return { text: '', provider: 'none', model: GROQ_MODEL, error: true, stopReason: '' }
      }
    }
  }

  try {
    const r = await callGroq(o)
    return { ...r, provider: 'groq', error: false }
  } catch (err) {
    console.error(`[llm] Groq FAILED model=${GROQ_MODEL}: ${err instanceof Error ? err.message : String(err)}`)
    return { text: '', provider: 'none', model: GROQ_MODEL, error: true, stopReason: '' }
  }
}

/** Did the model stop because it hit the ceiling, whichever vendor answered? */
export function wasCutOff(stopReason: string): boolean {
  return stopReason === 'length' || stopReason === 'max_tokens'
}
