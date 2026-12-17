// A call nobody answered must still be on the record (packaging + ZeeDesk).
//
// Ported from WizPack (lib/missedcall.ts, 10 Dec 2026). Before this, a caller
// who rang a packaging or ZeeDesk number, got no agent and hung up before the
// voicemail beep left NOTHING behind: no lead, no timeline row, no callback.
//
// So the moment a call is known to be unanswered (nobody to ring, or the
// browsers were rung and nobody picked up) it is filed: the caller's lead is
// found by number or created (lib/inbound.ts leadForCaller, the same path as
// voicemails, answered calls and WhatsApp, so it shows in the leads list; a
// phone-only lead has no email and stays out of billing as before), a crm_call
// row with status 'inbound_missed' goes on its timeline, and the lead's owner
// gets a callback task. A voicemail left afterwards carries the same CallSid,
// so the two rows fold into one call and 'voicemail' wins.
//
// SPORTS IS NEVER FILED. The voice webhooks are shared with sports and sports
// has the 'calls' feature too, so the gate is missedCallsApply() on the
// workspace that owns the DIALLED number.
//
// Twilio retries webhooks: filing is keyed on the CallSid (one call row per
// sid per lead; the task id is derived from the sid, so a duplicate write is a
// revision of the same task, never a second task). Routing is NOT touched: a
// lead with no owner keeps none, and its callback task is left unassigned,
// where the whole team sees it on Tasks.

import { supabase } from './supabase'
import { CRM_CALL_ROLE } from './crm'
import { findLeadByPhone, leadForCaller } from './inbound'
import { MISSED_CALL_LEAD_MESSAGE, isQuoteSessionId } from './quoteintake'
import { workspaceForBusinessNumber } from './twilio'
import { getAssignment } from './assignment'
import { defaultOwnerForSite, siteWorkspace } from './workspaces'
import { CRM_TASK_ROLE, parseCrmTask } from './tasks'
import {
  missedCallsApply, missedCallInput, missedCallMessage, buildCallbackTask,
  closedCallbackTask, openCallbackTasks, callbackTaskId,
} from './missedcallcore'

export * from './missedcallcore'

export interface FileResult {
  filed: boolean
  why?: string
  sessionId?: string
  siteId?: string
  createdLead?: boolean
  taskId?: string
  owner?: string | null
  /** Dry run: what would have been written. */
  dry?: boolean
}

/** Has this call already been filed on this lead? */
async function sidOnLead(sessionId: string, sid: string): Promise<boolean> {
  const { data } = await supabase.from('chat_logs').select('id')
    .eq('session_id', sessionId).eq('role', CRM_CALL_ROLE)
    .like('message', `%"sid":"${sid.replace(/[%_"\\]/g, '')}"%`).limit(1)
  return !!data?.length
}

/** A readable label for the callback task: the lead's name, never a number
 *  (a task title is shown to members who may not see contacts). */
async function leadLabel(sessionId: string): Promise<string> {
  if (!isQuoteSessionId(sessionId)) return ''
  const { data } = await supabase.from('leads').select('name').eq('id', sessionId.slice('quote-'.length)).maybeSingle()
  return String(data?.name ?? '').trim()
}

export async function fileMissedCall(
  raw: { caller?: string | null; called?: string | null; callSid?: string | null; at?: string },
  opts: { dry?: boolean } = {},
): Promise<FileResult> {
  const input = missedCallInput(raw)
  if (!input.ok) return { filed: false, why: input.why }
  const workspace = workspaceForBusinessNumber(input.called)
  if (!workspace) return { filed: false, why: 'dialled number belongs to no workspace' }
  if (!missedCallsApply(workspace)) return { filed: false, why: `not filed for ${workspace}` }

  if (opts.dry) {
    const known = await findLeadByPhone(input.caller, workspace)
    const already = known ? await sidOnLead(known.sessionId, input.sid) : false
    const owner = known ? ((await getAssignment(known.sessionId)) ?? defaultOwnerForSite(known.siteId)) : null
    return {
      filed: false, dry: true, why: already ? 'already filed' : known ? 'would file on existing lead' : 'would create a new lead',
      sessionId: known?.sessionId, siteId: known?.siteId, createdLead: !known, owner,
      taskId: callbackTaskId(input.sid),
    }
  }

  const found = await leadForCaller(input.caller, workspace, MISSED_CALL_LEAD_MESSAGE, { calledNumber: input.called })
  if (!found) return { filed: false, why: 'no lead (withheld number or dropped as a pitch)' }
  // Belt and braces: the lead must sit in a workspace this applies to.
  if (!missedCallsApply(siteWorkspace(found.siteId))) return { filed: false, why: 'lead is outside packaging/ZeeDesk' }
  if (await sidOnLead(found.sessionId, input.sid)) {
    return { filed: false, why: 'already filed', sessionId: found.sessionId, siteId: found.siteId }
  }

  const at = raw.at ?? new Date().toISOString()
  const { error } = await supabase.from('chat_logs').insert([{
    session_id: found.sessionId, site_id: found.siteId, role: CRM_CALL_ROLE,
    message: missedCallMessage({ sid: input.sid, at, to: input.called }),
  }])
  if (error) throw new Error(`missed call row: ${error.message}`)

  // The callback task, for whoever owns the lead now. No owner → unassigned.
  const owner = (await getAssignment(found.sessionId)) ?? defaultOwnerForSite(found.siteId)
  const task = buildCallbackTask({ sid: input.sid, owner, label: await leadLabel(found.sessionId) })
  const t = await supabase.from('chat_logs').insert([{
    session_id: found.sessionId, site_id: found.siteId, role: CRM_TASK_ROLE,
    message: JSON.stringify(task), created_at: task.created_at,
  }])
  if (t.error) console.error('[missed-call] task insert failed', t.error.message)

  return {
    filed: true, sessionId: found.sessionId, siteId: found.siteId, createdLead: found.created,
    owner, taskId: t.error ? undefined : task.id,
  }
}

/** Somebody called this lead (placed, logged, or answered the customer's next
 *  call): close its open callback tasks. Packaging + ZeeDesk only; a no-op
 *  for sports, which never has such tasks. Never throws. */
export async function closeCallbackTasks(sessionId: string, siteId: string, by: string): Promise<number> {
  try {
    if (!missedCallsApply(siteWorkspace(siteId))) return 0
    const { data } = await supabase.from('chat_logs').select('message')
      .eq('session_id', sessionId).eq('role', CRM_TASK_ROLE).like('message', '%"id":"t_call_%')
      .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(1000)
    const open = openCallbackTasks((data ?? []).map((r) => parseCrmTask(r.message)))
    if (!open.length) return 0
    const at = new Date()
    const rows = open.map((t) => ({
      session_id: sessionId, site_id: siteId, role: CRM_TASK_ROLE,
      message: JSON.stringify(closedCallbackTask(t, by || 'Phone line', at)), created_at: at.toISOString(),
    }))
    const { error } = await supabase.from('chat_logs').insert(rows)
    if (error) { console.error('[missed-call] closing callback tasks failed', error.message); return 0 }
    return rows.length
  } catch (e) {
    console.error('[missed-call] closing callback tasks failed', e)
    return 0
  }
}
