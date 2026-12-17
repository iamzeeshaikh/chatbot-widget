// Missed calls — the pure half (no I/O, safe in the browser and in tests).
// Server I/O lives in lib/missedcall.ts (filing + callback tasks) and
// lib/missedcalls.ts (the Missed calls list). Ported from WizPack
// (lib/missedcall.ts, lib/missedcalls.ts, /api/leads/[id]/call/log, 10 Dec 2026).
//
// PACKAGING + ZEEDESK ONLY. The Twilio voice routes are shared with sports, and
// sports has 'calls' too, so `missedCallsApply()` asks the workspace's KIND as
// well as the feature: a sports call is never filed, tasked or listed here.
//
// A missed call is a crm_call row with status 'inbound_missed' (rang out, no
// message) or 'voicemail' (a message was left). A voicemail recorded after an
// unanswered ring carries the SAME CallSid, so the two rows fold into one call
// (foldCall: a blank field keeps what the earlier row said) and 'voicemail'
// wins. It counts as called back once a person calls the lead afterwards
// (placed from the record, the browser softphone, or logged by hand) or the
// customer's next call is answered.

import type { CallEntry, ManualCallOutcome } from './call'
import { isManualCallOutcome } from './call'
import type { CrmTaskEntry } from './tasks'
import { hasFeature, workspaceKind, type Workspace } from './workspaces'

export const MISSED_CALL_STATUS = 'inbound_missed'
export const MISSED_WINDOW_DAYS = 60
/** Callback tasks carry a DETERMINISTIC id built from the CallSid, so a
 *  retried webhook (or two handlers racing) writes a revision of the same task
 *  — collapseRevisions folds it into one — never a second task. */
export const CALLBACK_TASK_PREFIX = 't_call_'
export const CALLBACK_DUE_MINUTES = 10
/** Who wrote the task, as shown on Tasks ("Created … by"). Not an email, so
 *  no reminder or push is ever addressed to it. */
export const CALLBACK_TASK_AUTHOR = 'Phone line'

/** Does missed-call filing / the Missed calls list apply to this workspace? */
export function missedCallsApply(ws: Workspace | null | undefined): ws is Workspace {
  return !!ws && workspaceKind(ws) === 'packaging' && hasFeature(ws, 'calls')
}

export const isMissedCall = (c: Pick<CallEntry, 'status'>): boolean =>
  c.status === 'voicemail' || c.status === MISSED_CALL_STATUS

export const isInboundCall = (c: Pick<CallEntry, 'status'>): boolean =>
  c.status === 'voicemail' || c.status.startsWith('inbound')

/** A call that answers an earlier missed one: a person called the lead
 *  (placed or logged — `by` is a member's email), or the customer rang again
 *  and somebody picked up. */
export function isCallbackCall(c: Pick<CallEntry, 'status' | 'by' | 'duration'>): boolean {
  if (isMissedCall(c)) return false
  if (String(c.by ?? '').includes('@')) return true
  return (c.status === 'inbound' || c.status === 'inbound_whatsapp') && (c.duration ?? 0) > 0
}

/** Same fold as the record (lib/leadrecord.ts): a blank field keeps what the
 *  earlier row of the same sid said; only a filled one overwrites. */
export function foldCall(prev: CallEntry | undefined, c: CallEntry): CallEntry {
  return !prev ? c : {
    ...prev,
    ...(c.by ? { by: c.by } : {}),
    ...(c.at ? { at: c.at } : {}),
    ...(c.status ? { status: c.status } : {}),
    ...(c.duration !== undefined ? { duration: c.duration } : {}),
    ...(c.recordingSid ? { recordingSid: c.recordingSid } : {}),
    ...(c.to ? { to: c.to } : {}),
  }
}

/** The crm_call row filed for a call nobody answered. */
export function missedCallMessage(input: { sid: string; at: string; to: string }): string {
  return JSON.stringify({ sid: input.sid, by: '', at: input.at, status: MISSED_CALL_STATUS, duration: 0, to: input.to })
}

/** Normalise what Twilio sent into filing input, or say why nothing is filed. */
export function missedCallInput(raw: { caller?: string | null; called?: string | null; callSid?: string | null }):
  { ok: true; caller: string; called: string; sid: string } | { ok: false; why: string } {
  const caller = String(raw.caller ?? '').replace(/^whatsapp:/, '').trim()
  const called = String(raw.called ?? '').trim()
  const sid = String(raw.callSid ?? '').trim()
  if (!sid) return { ok: false, why: 'no CallSid' }
  if (!called) return { ok: false, why: 'no dialled number' }
  if (!caller) return { ok: false, why: 'no caller number' }
  // Same refusal as lib/inbound.ts leadForCaller: nothing to call back.
  const digits = caller.replace(/\D/g, '')
  if (digits.length < 7 || digits === '266696687' || /anonymous|restricted|unknown|private/i.test(caller)) {
    return { ok: false, why: 'withheld number' }
  }
  return { ok: true, caller, called, sid }
}

export function callbackTaskId(sid: string): string {
  return `${CALLBACK_TASK_PREFIX}${String(sid).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)}`
}

export const isCallbackTask = (t: Pick<CrmTaskEntry, 'id'>): boolean => t.id.startsWith(CALLBACK_TASK_PREFIX)

/** The callback task for one missed call. `owner` null = the lead has no
 *  owner: the task is left unassigned (visible on the team's Tasks list), and
 *  the lead is NOT given one — routing is not this feature's business. */
export function buildCallbackTask(input: {
  sid: string; owner: string | null; label: string; voicemail?: boolean; now?: Date
}): CrmTaskEntry {
  const now = input.now ?? new Date()
  const due = new Date(now.getTime() + CALLBACK_DUE_MINUTES * 60_000).toISOString()
  const who = input.label.trim() || 'a new caller'
  return {
    id: callbackTaskId(input.sid),
    title: `Call back: missed call from ${who}`.slice(0, 200),
    type: 'call',
    due_at: due,
    assignee: (input.owner ?? '').trim().toLowerCase(),
    status: 'open',
    created_by: CALLBACK_TASK_AUTHOR,
    created_at: now.toISOString(),
  }
}

/** The revision that closes an open callback task once somebody called. */
export function closedCallbackTask(t: CrmTaskEntry, by: string, now: Date = new Date()): CrmTaskEntry {
  const at = now.toISOString()
  return { ...t, status: 'done', completed_by: by, completed_at: at, updated_by: by, updated_at: at }
}

/** Open callback tasks among a lead's task revisions (ascending), newest wins. */
export function openCallbackTasks(revisions: (CrmTaskEntry | null)[]): CrmTaskEntry[] {
  const byId = new Map<string, CrmTaskEntry>()
  for (const t of revisions) if (t) byId.set(t.id, t)
  return [...byId.values()].filter((t) => isCallbackTask(t) && t.status === 'open' && !t.deleted)
}

// ── "Log a call" ────────────────────────────────────────────────────────────
export interface ManualCallRow {
  sid: string; by: string; at: string; status: ManualCallOutcome; duration: number
  manual: true; direction: 'outbound' | 'inbound'; note?: string
}

/** Validate the Log-a-call form into the crm_call row it writes. */
export function buildManualCall(body: Record<string, unknown>, by: string, now: Date = new Date(), rand: () => number = Math.random):
  { ok: true; row: ManualCallRow } | { ok: false; error: string } {
  const outcome = body.outcome
  if (!isManualCallOutcome(outcome)) return { ok: false, error: 'Pick what happened on the call.' }
  const direction = body.direction === 'inbound' ? 'inbound' : 'outbound'
  const minutes = Number(body.minutes)
  const duration = outcome === 'talked' && Number.isFinite(minutes) && minutes > 0 ? Math.min(600 * 60, Math.round(minutes * 60)) : 0
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 4000) : ''
  return {
    ok: true,
    row: {
      sid: `manual-${now.getTime().toString(36)}-${rand().toString(36).slice(2, 8)}`,
      by, at: now.toISOString(), status: outcome, duration, manual: true, direction,
      ...(note ? { note } : {}),
    },
  }
}

// ── The list: one lead's calls → its missed calls ──────────────────────────
const ms = (s: string | null | undefined): number => {
  const v = String(s ?? '')
  if (!v) return 0
  return Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(v) ? v : `${v}Z`) || 0
}

export interface MissedOnLead {
  call: CallEntry
  /** The first call after it that answers it, or null = not called back. */
  callback: CallEntry | null
  /** This call opened the lead (only meaningful for a lead a call created). */
  firstInbound: boolean
}

/** Every missed call on one lead since `sinceMs`, each with the call that
 *  answered it. `calls` = the lead's folded calls (any order). */
export function missedOnLead(calls: CallEntry[], sinceMs: number): MissedOnLead[] {
  const ordered = [...calls].sort((a, b) => ms(a.at) - ms(b.at))
  const first = ordered.find(isInboundCall)
  const out: MissedOnLead[] = []
  for (const c of ordered) {
    if (!isMissedCall(c)) continue
    const t = ms(c.at)
    if (!t || t < sinceMs) continue
    const callback = ordered.find((x) => x !== c && isCallbackCall(x) && ms(x.at) > t) ?? null
    out.push({ call: c, callback, firstInbound: first?.sid === c.sid })
  }
  return out
}

/** The lead's newest missed call still waiting on a callback (record banner). */
export function openMissedCall(calls: CallEntry[], sinceMs: number): CallEntry | null {
  const open = missedOnLead(calls, sinceMs).filter((m) => !m.callback)
  return open.length ? open[open.length - 1].call : null
}

export const CALLBACK_OUTCOME: Record<string, string> = {
  completed: 'talked', 'no-answer': 'no answer', busy: 'busy', failed: 'failed', canceled: 'cancelled',
  ringing: 'ringing', 'in-progress': 'in progress', talked: 'talked', 'left-voicemail': 'left a voicemail',
  'wrong-number': 'wrong number', inbound: 'answered their next call', inbound_whatsapp: 'answered their next WhatsApp call',
}
