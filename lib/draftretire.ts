// A person wrote to the customer, so the bot's unsent first-reply draft is
// stale: sending it now would greet a customer we are already talking to.
// Laurie Chassé sat in "Bot draft ready" for five days after Samir had
// answered her (owner, 2026-10-28). Called after an agent's email goes out.
//
// Revisions, never deletes: the draft gets a 'discarded' row and its bot task a
// 'done' row, exactly as Discard and Complete would write them.

import { supabase } from './supabase'
import { writeControlRow } from './leadrecord'
import { CRM_BOT_DRAFT_ROLE, foldDrafts, type BotDraft } from './botdraft'
import { siteWorkspace, workspaceKind } from './workspaces'
import { siblingSession } from './leadtier'
import { withdrawable } from './draftwithdrawcore'
import { CRM_TASK_ROLE, parseCrmTask } from './tasks'
import { CRM_NOTE_ROLE } from './crm'

const FIRST_REPLY_TASK = /^Review and send the first reply/

export async function retireFirstDrafts(sessionId: string, siteId: string, by: string): Promise<number> {
  const { data } = await supabase.from('chat_logs').select('role, message')
    .eq('session_id', sessionId).in('role', [CRM_BOT_DRAFT_ROLE, CRM_TASK_ROLE])
    .order('created_at', { ascending: true }).range(0, 4999)
  const rows = (data ?? []) as { role: string; message: string }[]
  const now = new Date().toISOString()
  const why = 'an agent already emailed this customer'
  let n = 0
  for (const d of foldDrafts(rows)) {
    if (d.status !== 'pending' || d.step !== 'first') continue
    await writeControlRow({ sessionId, siteId, role: CRM_BOT_DRAFT_ROLE, message: JSON.stringify({ ...d, status: 'discarded', by, decidedAt: now, why }) })
    n++
  }
  const tasks = new Map<string, ReturnType<typeof parseCrmTask>>()
  for (const r of rows) if (r.role === CRM_TASK_ROLE) { const t = parseCrmTask(r.message); if (t) tasks.set(t.id, t) }
  for (const t of tasks.values()) {
    if (!t || t.deleted || t.status !== 'open' || t.created_by !== 'zeeops-bot' || !FIRST_REPLY_TASK.test(t.title)) continue
    await writeControlRow({ sessionId, siteId, role: CRM_TASK_ROLE, message: JSON.stringify({ ...t, status: 'done', updated_by: by, updated_at: now, completed_by: by, completed_at: now }) })
  }
  return n
}

const DRAFT_TASK: Record<BotDraft['step'], RegExp> = {
  first: FIRST_REPLY_TASK,
  reply: /^Review and send the reply/,
}

/**
 * Withdraw the bot's pending drafts on this lead (and its chat twin): each
 * gets a 'discarded' revision with the reason, and the bot's "Review and send"
 * task for it is closed. Used when the lead is marked not-a-lead / spam /
 * duplicate (18 Dec 2026: a lead marked Duplicate at 18:41 still had its draft,
 * and it was sent to gmail.con at 19:55), and when the customer writes again
 * after a draft was parked (`before`: only drafts written before that moment;
 * `keepInbound`: never the draft that answers that very email).
 *
 * Packaging and ZeeDesk only: a sports lead is left exactly as it was.
 * Never throws; returns how many drafts were withdrawn.
 */
export async function withdrawPendingDrafts(sessionId: string, siteId: string, by: string, why: string,
  opts: { before?: string; keepInbound?: string; withTwin?: boolean } = {}): Promise<number> {
  const ws = siteWorkspace(siteId)
  if (!ws || workspaceKind(ws) !== 'packaging') return 0
  try {
    const sessions = [sessionId]
    if (opts.withTwin !== false) {
      const twin = await siblingSession(sessionId).catch(() => null)
      if (twin && twin !== sessionId) sessions.push(twin)
    }
    let n = 0
    for (const sid of sessions) {
      const { data } = await supabase.from('chat_logs').select('role, message')
        .eq('session_id', sid).in('role', [CRM_BOT_DRAFT_ROLE, CRM_TASK_ROLE])
        .order('created_at', { ascending: true }).range(0, 4999)
      const rows = (data ?? []) as { role: string; message: string }[]
      const pending = withdrawable(foldDrafts(rows), opts)
      if (!pending.length) continue
      const now = new Date().toISOString()
      const steps = new Set<BotDraft['step']>()
      for (const d of pending) {
        const { error } = await writeControlRow({ sessionId: sid, siteId, role: CRM_BOT_DRAFT_ROLE, message: JSON.stringify({ ...d, status: 'discarded', by, decidedAt: now, why }) })
        if (error) { console.error('[draftretire] withdraw failed:', sid, d.id, error); continue }
        steps.add(d.step); n++
      }
      if (steps.size) {
        await writeControlRow({ sessionId: sid, siteId, role: CRM_NOTE_ROLE, message: JSON.stringify({
          id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
          body: `The bot's unsent draft was withdrawn — ${why}.`, author: by, at: now,
        }) })
      }
      // Close the bot's task for each withdrawn kind — unless another draft of
      // the same kind is still pending (it is that draft's task now).
      const stillPending = new Set(foldDrafts(rows).filter((d) => d.status === 'pending' && !pending.some((p) => p.id === d.id)).map((d) => d.step))
      const tasks = new Map<string, NonNullable<ReturnType<typeof parseCrmTask>>>()
      for (const r of rows) if (r.role === CRM_TASK_ROLE) { const t = parseCrmTask(r.message); if (t) tasks.set(t.id, t) }
      for (const t of tasks.values()) {
        if (t.deleted || t.status !== 'open' || t.created_by !== 'zeeops-bot') continue
        const step = ([...steps] as BotDraft['step'][]).find((s) => !stillPending.has(s) && DRAFT_TASK[s].test(t.title))
        if (!step) continue
        await writeControlRow({ sessionId: sid, siteId, role: CRM_TASK_ROLE, message: JSON.stringify({ ...t, status: 'done', updated_by: by, updated_at: now, completed_by: by, completed_at: now }) })
      }
    }
    return n
  } catch (e) {
    console.error('[draftretire] withdraw failed (non-fatal):', sessionId, e instanceof Error ? e.message : e)
    return 0
  }
}
