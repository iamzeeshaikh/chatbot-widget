// Ask ZeeOps on one lead — the I/O half (lib/askleadops.ts is the pure half
// and explains the rules). The context comes from loadLeadRecord, the same
// loader the record page renders, so it is already masked for a member who
// may not see contacts; the site's own facts come from lib/sitefacts.ts, the
// source the WhatsApp assistant is held to.

import { supabase } from './supabase'
import type { Member } from './auth'
import { canSeeContacts } from './pii'
import { loadLeadRecord } from './leadrecord'
import { readLeadTier, siblingSession } from './leadtier'
import { siteFacts } from './sitefacts'
import { SITE_DOMAINS } from './sitedomains'
import { storedMemberNames } from './membername'
import { agentDisplayName } from './agentname'
import { lessonsBlock } from './botlearn'
import { sanitizeHtml } from './richtext'
import { draftTextToHtml } from './draftrich'
import { REMINDER_SITE } from './reminders'
import { productName } from './workspaces'
import { formatDateTime } from './datetime'
import { llmComplete } from './llm'
import { askScope, agentKeyOf, deskSafe, ASK_OPS_MODEL, CRM_ASK_ROLE, ASK_DAILY_CAP } from './askops'
import { askSession, askCountToday, type AskFile, type AskTurn } from './askopsload'
import {
  buildLeadContext, customerWords, leadAskSystem, leadContextBlock, finishLeadAnswer,
  composeSystem, composeUserBlock, tidyCompose, composeProblem,
  type LeadAskContext, type ComposeAction,
} from './askleadops'

const CTX_MS = 60_000
const cache = new Map<string, { at: number; ctx: LeadAskContext; facts: string; contacts: boolean }>()

export type LeadLoad = { ok: true; ctx: LeadAskContext; facts: string; contacts: boolean } | { ok: false; status: 403 | 404; error: string }

/**
 * The lead's context for this member. `guardLeadAccess` has already run in the
 * route; on top of it an "own"-scope member (lib/askops.ts) may not ask about
 * a lead a colleague owns — the box's own rule, stricter than the board's.
 */
export async function loadLeadAsk(member: Member, id: string, opts: { fresh?: boolean } = {}): Promise<LeadLoad> {
  const key = `${member.id}:${id}`
  const hit = cache.get(key)
  if (hit && !opts.fresh && Date.now() - hit.at < CTX_MS) return { ok: true, ctx: hit.ctx, facts: hit.facts, contacts: hit.contacts }
  const record = await loadLeadRecord(member, id)
  if (!record) return { ok: false, status: 404, error: 'That lead was not found.' }
  if (askScope(member) === 'own' && record.owner && agentKeyOf(record.owner) !== agentKeyOf(member.email)) {
    return { ok: false, status: 403, error: 'This lead belongs to a colleague, so the assistant cannot open it for you.' }
  }
  const sib = await siblingSession(id).catch(() => null)
  const [tier, names, facts, payRows] = await Promise.all([
    readLeadTier(id).catch(() => null),
    storedMemberNames(),
    siteFacts(record.siteId).catch(() => null),
    supabase.from('chat_logs').select('message, created_at').in('session_id', sib ? [id, sib] : [id])
      .eq('role', 'crm_pay_link').order('created_at', { ascending: false }).limit(20),
  ])
  let linkAt: string | null = null, sent = false
  for (const r of payRows.data ?? []) {
    try {
      const o = JSON.parse(r.message) as { kind?: string; at?: string }
      if (o.kind === 'link' && !linkAt) linkAt = o.at ?? r.created_at
      if (o.kind === 'sent') sent = true
    } catch { /* not a row we read */ }
  }
  const ownerName = record.owner
    ? ([...names].find(([e]) => agentKeyOf(e) === agentKeyOf(record.owner))?.[1] ?? agentDisplayName(record.owner))
    : 'unassigned'
  const ctx = buildLeadContext(record, {
    tier: tier?.tier ? `Tier ${tier.tier}` : null,
    owner: ownerName,
    siteDomain: SITE_DOMAINS[record.siteId] ?? null,
    payment: linkAt || sent ? { linkSent: sent, linkAt } : null,
  })
  const contacts = canSeeContacts(member)
  const factText = facts?.text ?? ''
  cache.set(key, { at: Date.now(), ctx, facts: factText, contacts })
  return { ok: true, ctx, facts: factText, contacts }
}

async function log(member: Member, entry: Record<string, unknown>) {
  await supabase.from('chat_logs').insert({
    site_id: REMINDER_SITE, session_id: askSession(member.id), role: CRM_ASK_ROLE,
    message: JSON.stringify({ by: member.email, at: new Date().toISOString(), scope: askScope(member), ...entry }),
  })
}

const capped = async (member: Member) => (await askCountToday(member)) >= ASK_DAILY_CAP
const CAP_MSG = `You have used the assistant ${ASK_DAILY_CAP} times today, which is the daily limit. It resets at midnight.`

export interface LeadAskResult { ok: boolean; status: number; answer?: string; error?: string }

export async function answerLeadAsk(member: Member, id: string, question: string, history: AskTurn[], files: AskFile[]): Promise<LeadAskResult> {
  if (await capped(member)) return { ok: false, status: 429, error: CAP_MSG }
  const started = Date.now()
  const l = await loadLeadAsk(member, id)
  if (!l.ok) return { ok: false, status: l.status, error: l.error }
  const attach: Record<string, unknown>[] = files.map((f) => f.type === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.data } }
    : { type: 'image', source: { type: 'base64', media_type: f.type, data: f.data } })
  const messages: { role: 'user' | 'assistant'; content: string | Record<string, unknown>[] }[] = [
    { role: 'user', content: [{ type: 'text', text: leadContextBlock(l.ctx, l.facts, member.email.split('@')[0]), cache_control: { type: 'ephemeral' } }] },
    { role: 'assistant', content: 'Understood. I will answer only from this lead record and the site facts.' },
    ...history.slice(-6).map((t) => ({ role: t.role, content: t.text.slice(0, 4000) })),
    { role: 'user', content: [...attach, { type: 'text', text: `Now: ${formatDateTime(new Date().toISOString())} (Pakistan time).${files.length ? ` ${files.length} file(s) attached above.` : ''}\n\nQuestion: ${question}` }] },
  ]
  const r = await llmComplete({
    feature: 'asklead',
    system: leadAskSystem(productName(member.workspace)), messages: [{ role: 'user', content: question }], anthropicMessages: messages,
    model: ASK_OPS_MODEL, maxTokens: 4000, effort: 'low', noFallback: true, serverFallback: true, timeoutMs: 75_000,
  })
  let out: LeadAskResult
  if (r.error || !r.text.trim()) {
    out = r.stopReason === 'refusal'
      ? { ok: true, status: 200, answer: 'I cannot help with that question here.' }
      : { ok: false, status: 503, error: 'The assistant is not available right now. Please try again in a minute.' }
  } else {
    out = { ok: true, status: 200, answer: deskSafe(finishLeadAnswer(r.text, l.contacts), productName(member.workspace)) + (r.stopReason === 'max_tokens' ? '\n\n(The answer was cut short. Ask for the rest.)' : '') }
  }
  await log(member, {
    mode: 'lead', leadId: id, q: question.slice(0, 600), a: (out.answer ?? out.error ?? '').slice(0, 1500),
    ms: Date.now() - started, model: r.model, ok: out.ok,
    files: files.map((f) => ({ name: f.name.slice(0, 80), type: f.type, size: f.size })),
  })
  return out
}

export interface ComposeResult { ok: boolean; status: number; html?: string; text?: string; problem?: string | null; error?: string }

/**
 * One suggested email for the editor. Two tries, the second told what was
 * wrong with the first; a suggestion that still breaks a rule comes back WITH
 * the problem, and the UI will not let it be used as-is.
 */
// Both compose tries together, leaving ~20s of the route's 120s for loading
// the lead and logging.
const COMPOSE_BUDGET_MS = 95_000

export async function composeForLead(member: Member, id: string, action: ComposeAction, instruction: string, draftText: string): Promise<ComposeResult> {
  if (await capped(member)) return { ok: false, status: 429, error: CAP_MSG }
  const started = Date.now()
  const l = await loadLeadAsk(member, id)
  if (!l.ok) return { ok: false, status: l.status, error: l.error }
  const system = composeSystem(l.ctx, await lessonsBlock(member.workspace === 'zeedesk' ? 'zeedesk' : 'packaging'))
  const customer = customerWords(l.ctx)
  let text = '', problem: string | null = null, model = ''
  // One time budget for both tries, inside the route's maxDuration (120s) with
  // a margin: two 75s tries could run 150s and Vercel killed the function with
  // a bare 504, unlogged and uncharged (reviewer, 2 Dec 2026).
  const deadline = started + COMPOSE_BUDGET_MS
  let outOfTime = false
  for (let attempt = 0; attempt < 2; attempt++) {
    const left = deadline - Date.now()
    if (left < 15_000) { outOfTime = attempt > 0 || left <= 0; break }
    const r = await llmComplete({
      feature: 'asklead-compose',
      system, messages: [{ role: 'user', content: composeUserBlock(l.ctx, l.facts, action, instruction, draftText, problem ?? undefined) }],
      model: ASK_OPS_MODEL, maxTokens: 4000, effort: 'low', noFallback: true, serverFallback: true, timeoutMs: Math.min(75_000, left),
    })
    if (Date.now() >= deadline) outOfTime = !r.text.trim()
    model = r.model
    if (r.error || !r.text.trim()) {
      if (r.stopReason === 'refusal') { problem = 'the assistant declined to write this one'; break }
      continue
    }
    text = tidyCompose(r.text)
    problem = composeProblem(text, l.facts, customer, { uk: l.ctx.ukSite, domain: l.ctx.siteDomain })
    if (!problem) break
  }
  const out: ComposeResult = text
    ? { ok: true, status: 200, text: l.contacts ? text : (finishLeadAnswer(text, false)), html: sanitizeHtml(draftTextToHtml(l.contacts ? text : finishLeadAnswer(text, false))), problem }
    : { ok: false, status: outOfTime ? 504 : 503, error: outOfTime ? 'The assistant took too long this time. Please try again.' : 'The assistant is not available right now. Please try again in a minute.' }
  await log(member, {
    mode: 'compose', leadId: id, action, q: instruction.slice(0, 600), a: (out.text ?? out.error ?? '').slice(0, 1500),
    problem, ms: Date.now() - started, model, ok: out.ok,
  })
  return out
}

/** The agent's own edit of a rejected suggestion, checked against the same rules. No model call. */
export async function checkComposeText(member: Member, id: string, text: string): Promise<ComposeResult> {
  const l = await loadLeadAsk(member, id)
  if (!l.ok) return { ok: false, status: l.status, error: l.error }
  const t = tidyCompose(text)
  const problem = composeProblem(t, l.facts, customerWords(l.ctx), { uk: l.ctx.ukSite, domain: l.ctx.siteDomain })
  return { ok: true, status: 200, text: t, html: sanitizeHtml(draftTextToHtml(t)), problem }
}
