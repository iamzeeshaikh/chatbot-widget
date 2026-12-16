// Ask ZeeOps — the I/O half (lib/askops.ts is the pure half and explains the
// three rules). Everything here goes through loaders the dashboard already
// uses, so the box can never say something a screen does not: the
// Opportunities loader (customer waiting, invoices, hot), the board loader
// (stage, unread replies, tasks per lead), the Tasks loader and the Sales
// ledger. No query of its own is unbounded.

import { supabase, inChunks } from './supabase'
import type { Member } from './auth'
import { canSeeContacts } from './pii'
import { loadOpportunities } from './opportunityload'
import { loadPipeline } from './pipeline'
import { loadMemberTasks } from './taskquery'
import { readSales } from './sales'
import { figures, directStream } from './salescore'
import { productName } from './workspaces'
import { storedMemberNames } from './membername'
import { agentDisplayName } from './agentname'
import { ASSIGNMENT_ROLE, deriveAssignments } from './assignment'
import { REMINDER_SITE } from './reminders'
import { formatDateTime, pktDateTimeToUtc, pktDayKey } from './datetime'
import { llmComplete } from './llm'
import {
  buildAskSnapshot, agentKeyOf, askScope, finishAnswer, askContextBlock, askQuestionBlock, deskSafe,
  askSystem, ASK_OPS_MODEL, CRM_ASK_ROLE, ASK_DAILY_CAP,
  type AskSnapshot, type RawSale, type RawCard,
} from './askops'

const SNAPSHOT_MS = 2 * 60_000
const SALES_WINDOW_DAYS = 120
const BOARD_WINDOW_DAYS = 45
const cache = new Map<string, { at: number; data: AskSnapshot }>()

export const askSession = (memberId: string) => `zeeops-ask-${memberId}`

export async function loadAskSnapshot(member: Member, opts: { fresh?: boolean } = {}): Promise<AskSnapshot> {
  const hit = cache.get(member.id)
  if (hit && !opts.fresh && Date.now() - hit.at < SNAPSHOT_MS) return hit.data
  const now = new Date()
  const [opps, board, tasks, allSales, names] = await Promise.all([
    loadOpportunities(member),
    loadPipeline(member, { from: new Date(now.getTime() - BOARD_WINDOW_DAYS * 86_400_000).toISOString() }, { perColumn: 5000 }),
    loadMemberTasks(member),
    readSales(member.workspace),
    storedMemberNames(),
  ])

  const nameByKey = new Map<string, string>()
  for (const [email, n] of names) nameByKey.set(agentKeyOf(email), n)
  const keyByName = new Map<string, string>()
  for (const [k, n] of nameByKey) keyByName.set(n.trim().toLowerCase(), k)
  const nameOf = (k: string | null) => {
    const key = agentKeyOf(k)
    return key ? nameByKey.get(key) || agentDisplayName(key) : 'unassigned'
  }
  const siteName = new Map(board.options.sites.map((s) => [s.siteId, s.name]))

  // The agent's own direct sales only: the partner stream is another
  // arrangement and no agent's to ask about.
  const since = pktDayKey(new Date(now.getTime() - SALES_WINDOW_DAYS * 86_400_000))
  const recent = allSales.filter((s) => s.stream === directStream(member.workspace) && s.orderDate >= since)
  const leadIds = [...new Set(recent.map((s) => s.leadId).filter((x): x is string => !!x))]
  const assignRes = leadIds.length
    ? await inChunks(leadIds, (ids) => supabase.from('chat_logs').select('session_id, role, message, created_at')
      .eq('role', ASSIGNMENT_ROLE).in('session_id', ids).order('created_at', { ascending: true }))
    : { data: [] as { session_id: string; role: string; message: string }[] }
  const ownerOfLead = deriveAssignments(assignRes.data ?? [])
  const sales: RawSale[] = recent.map((s) => {
    const f = figures(s, null)
    const sp = (s.salesPerson ?? '').trim()
    // The lead's owner stands in only when nobody is named. A name that matches
    // no member is nobody's: falling back to the owner would show Steve's sale
    // to Mark as Mark's (reviewer, 2 Dec 2026); only "sees all" members see it.
    const ownerKey = sp.includes('@') ? agentKeyOf(sp)
      : sp ? (keyByName.get(sp.toLowerCase()) ?? null)
        : (s.leadId && ownerOfLead[s.leadId] ? agentKeyOf(ownerOfLead[s.leadId]) : null)
    return {
      customer: s.customer, orderDate: s.orderDate, orderAmount: s.orderAmount, currency: s.currency,
      received: f.received, status: f.status, production: s.production ?? null, tracking: s.tracking ?? '',
      salesPerson: sp, siteName: s.siteId ? (siteName.get(s.siteId) ?? s.siteId) : 'not recorded', leadId: s.leadId ?? null, ownerKey,
    }
  })

  const cards: RawCard[] = board.columns.flatMap((c) => c.cards).map((c) => ({
    id: c.id, mergedIds: c.mergedIds, name: c.name, siteName: c.siteName, stage: c.stage, owner: c.owner,
    createdAt: c.createdAt, unreadReplies: c.unreadReplies, openTasks: c.openTasks, overdueTasks: c.overdueTasks, value: c.value,
  }))

  const data = buildAskSnapshot({
    member, memberName: nameOf(member.email), contacts: canSeeContacts(member), now, nameOf,
    waiting: opps.waiting, noHuman: opps.noHuman, drafts: opps.drafts, invoices: opps.invoices, hot: opps.hot, older: opps.older,
    cards,
    tasks: tasks.filter((t) => t.status === 'open').map((t) => ({ title: t.title, type: t.type, due_at: t.due_at, bucket: t.bucket, assignee: t.assignee, leadId: t.leadId, leadName: t.leadName, siteName: t.siteName })),
    sales,
  })
  cache.set(member.id, { at: Date.now(), data })
  return data
}

/** Questions this member has asked since Karachi midnight. Bounded: a count, not rows. */
export async function askCountToday(member: Member): Promise<number> {
  const from = pktDateTimeToUtc(pktDayKey(new Date()), '00:00') ?? new Date(Date.now() - 86_400_000).toISOString()
  const { count } = await supabase.from('chat_logs').select('id', { count: 'exact', head: true })
    .eq('site_id', REMINDER_SITE).eq('session_id', askSession(member.id)).eq('role', CRM_ASK_ROLE).gte('created_at', from)
  return count ?? 0
}

export interface AskFile { name: string; type: string; size: number; data: string }
export interface AskTurn { role: 'user' | 'assistant'; text: string }
export interface AskResult { ok: boolean; status: number; answer?: string; usedLeads?: string[]; error?: string }

export async function answerAsk(member: Member, question: string, history: AskTurn[], files: AskFile[]): Promise<AskResult> {
  if (await askCountToday(member) >= ASK_DAILY_CAP) {
    return { ok: false, status: 429, error: `You have asked ${ASK_DAILY_CAP} questions today, which is the daily limit. It resets at midnight.` }
  }
  const started = Date.now()
  const snapshot = await loadAskSnapshot(member)
  const contacts = canSeeContacts(member)

  // Order matters for the prompt cache: the member's snapshot is one block
  // that stays identical for two minutes, then the earlier turns, then the
  // files and the question, which change every time.
  const attach: Record<string, unknown>[] = files.map((f) => f.type === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.data } }
    : { type: 'image', source: { type: 'base64', media_type: f.type, data: f.data } })
  const turns = history.slice(-6).map((t) => ({ role: t.role, content: t.text.slice(0, 4000) }))
  const messages: { role: 'user' | 'assistant'; content: string | Record<string, unknown>[] }[] = [
    { role: 'user', content: [{ type: 'text', text: askContextBlock(snapshot), cache_control: { type: 'ephemeral' } }] },
    { role: 'assistant', content: 'Understood. I will answer only from this snapshot.' },
    ...turns,
    { role: 'user', content: [...attach, { type: 'text', text: askQuestionBlock(question, formatDateTime(new Date().toISOString()), files.length) }] },
  ]

  const r = await llmComplete({
    feature: 'askops',
    system: askSystem(productName(member.workspace)), messages: [{ role: 'user', content: question }], anthropicMessages: messages,
    model: ASK_OPS_MODEL, maxTokens: 4000, effort: 'low', noFallback: true, serverFallback: true, timeoutMs: 75_000,
  })
  const ms = Date.now() - started
  let out: AskResult
  if (r.error || !r.text.trim()) {
    out = r.stopReason === 'refusal'
      ? { ok: true, status: 200, answer: 'I cannot help with that question here.', usedLeads: [] }
      : { ok: false, status: 503, error: 'The assistant is not available right now. Please try again in a minute.' }
  } else {
    const fin = finishAnswer(r.text, snapshot, contacts)
    out = { ok: true, status: 200, answer: deskSafe(fin.answer, productName(member.workspace)) + (r.stopReason === 'max_tokens' ? '\n\n(The answer was cut short. Ask for the rest.)' : ''), usedLeads: fin.usedLeads }
  }

  // Logged whatever happened, so a failing assistant is visible and the daily
  // cap counts attempts. Files are never stored: names, types and sizes only.
  await supabase.from('chat_logs').insert({
    site_id: REMINDER_SITE, session_id: askSession(member.id), role: CRM_ASK_ROLE,
    message: JSON.stringify({
      by: member.email, at: new Date().toISOString(), q: question.slice(0, 600), a: (out.answer ?? out.error ?? '').slice(0, 1500),
      ms, model: r.model, scope: askScope(member), ok: out.ok,
      files: files.map((f) => ({ name: f.name.slice(0, 80), type: f.type, size: f.size })),
    }),
  })
  return out
}
