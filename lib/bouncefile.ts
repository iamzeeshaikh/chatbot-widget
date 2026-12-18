// A delivery failure for an email we sent is filed on its lead (18 Dec 2026).
//
// Before this, the sweep stored Gmail's "Address not found" notice on the
// record as an inbound email and immediately marked it read, because it comes
// from mailer-daemon (a noise sender). Nobody got a task or a push, so a bounce
// was only ever noticed by an agent who happened to open that record. On a
// CHAT lead it was worse: the bot's email lives on the quote-<id> twin, the
// agents work the chat conversation, and that record never showed the notice
// at all (Tatsu Tea and Bibu, 18 Dec — both chat leads; the two form leads'
// bounces did sit on the record they work).
//
// Now: a note on the lead AND on its chat twin, so whichever record is open
// says so, and a task for the lead's owner "Email to <address> bounced — get
// the correct email", plus a push. Packaging and ZeeDesk only; the caller
// gates sports out. Runs once per bounce: the sweep dedupes on Gmail's message
// id before it gets here.

import { supabase } from './supabase'
import { writeControlRow } from './leadrecord'
import { getAssignment } from './assignment'
import { siblingSession } from './leadtier'
import { CRM_NOTE_ROLE, type CrmNoteEntry } from './crm'
import { CRM_TASK_ROLE, newTaskId, type CrmTaskEntry } from './tasks'
import { sendPushToMember } from './push'
import { siteWorkspace } from './workspaces'
import { isQuoteSessionId } from './quoteintake'
import { bounceDetails, bounceTaskTitle, newNoteId } from './emailcheckcore'
import type { CrmEmailInEntry } from './emailreply'

export const BOUNCE_ACTOR = 'zeeops-bot'

export interface BounceFiled { address: string | null; reason: string; owner: string; twin: string | null }

export async function fileBounce(opts: {
  sessionId: string; siteId: string; entry: CrmEmailInEntry
  /** The mailbox the thread lives in — the owner when the lead has none. */
  agent: string
  /** The address our email went to (the thread's To). */
  sentTo?: string
  now?: Date
}): Promise<BounceFiled> {
  const ws = siteWorkspace(opts.siteId)
  const now = (opts.now ?? new Date()).toISOString()
  const { address, reason } = bounceDetails(`${opts.entry.body ?? ''}\n${opts.entry.quoted ?? ''}`, opts.sentTo)
  const shown = address ?? 'the customer'
  const owner = ((await getAssignment(opts.sessionId).catch(() => null)) ?? opts.agent).toLowerCase()

  let who: string | null = null
  if (isQuoteSessionId(opts.sessionId)) {
    const { data } = await supabase.from('leads').select('name').eq('id', opts.sessionId.slice('quote-'.length)).maybeSingle()
    who = data?.name ? String(data.name) : null
  }

  const note: CrmNoteEntry = {
    id: newNoteId(),
    body: `Email to ${shown} bounced — ${reason}. The customer did not get it. Get the correct address, fix it on the record and send again.`,
    author: BOUNCE_ACTOR, at: now,
  }
  await writeControlRow({ sessionId: opts.sessionId, siteId: opts.siteId, role: CRM_NOTE_ROLE, message: JSON.stringify(note) })
  const twin = await siblingSession(opts.sessionId).catch(() => null)
  if (twin && twin !== opts.sessionId) {
    await writeControlRow({ sessionId: twin, siteId: opts.siteId, role: CRM_NOTE_ROLE, message: JSON.stringify({ ...note, id: newNoteId() }) })
  }

  const task: CrmTaskEntry = {
    id: newTaskId(), title: bounceTaskTitle(shown, reason, who), type: 'email',
    due_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    assignee: owner, status: 'open', created_by: BOUNCE_ACTOR, created_at: now,
  }
  await writeControlRow({ sessionId: opts.sessionId, siteId: opts.siteId, role: CRM_TASK_ROLE, message: JSON.stringify(task) })
  if (ws) {
    await sendPushToMember(owner, ws, {
      title: 'An email bounced',
      body: `${who ? `${who}: ` : ''}${shown} — ${reason}. Get the correct email.`.slice(0, 200),
      url: `/leads/${encodeURIComponent(opts.sessionId)}`, tag: `bounce-${opts.entry.gmailId}`,
    }).catch(() => 0)
  }
  return { address, reason, owner, twin }
}
