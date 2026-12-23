// Reading and writing the notification panel's rows (lib/notifycore.ts). Server only.
// Packaging + ZeeDesk only: nothing is kept for a sports member, and the route refuses sports.

import { supabase } from './supabase'
import { REMINDER_SITE } from './reminders'
import { scrubText } from './pii'
import { isWorkspace, workspaceKind } from './workspaces'
import {
  CRM_NOTIFY_ROLE, CRM_NOTIFY_READ_ROLE, NOTIFY_DAYS, NOTIFY_ROW_LIMIT,
  buildNotifyRow, foldNotifications, notifySession, type NotifyItem, type ReadMark,
} from './notifycore'

/** Does this workspace keep a bell list? Packaging and ZeeDesk only. */
export function notifyApplies(ws: string): boolean {
  return isWorkspace(ws) && workspaceKind(ws) === 'packaging'
}

/**
 * Keep one alert for one member. Called by sendPushToMember for every alert it
 * sends, whether or not the member has a device. NEVER throws and never
 * rejects: a row that does not save must not cost anybody their push.
 */
export async function recordNotification(email: string, ws: string, payload: { title: string; body: string; url: string; tag?: string }): Promise<void> {
  try {
    const to = String(email ?? '').trim().toLowerCase()
    if (!to || !notifyApplies(ws)) return
    const row = buildNotifyRow(payload, Date.now(), Math.random().toString(36).slice(2, 8))
    if (!row.t) return
    const { error } = await supabase.from('chat_logs').insert({
      site_id: REMINDER_SITE, session_id: notifySession(ws, to), role: CRM_NOTIFY_ROLE, message: JSON.stringify(row),
    })
    if (error) console.error('[notify] alert not kept (non-fatal):', error.message)
  } catch (err) {
    console.error('[notify] alert not kept (non-fatal):', err instanceof Error ? err.message : err)
  }
}

/**
 * The member's own list, newest first. ONE query on the member's own session
 * (the session_id + created_at index), a week back, at most NOTIFY_ROW_LIMIT
 * small rows. `hideContacts`: addresses and numbers are masked, as the push is.
 */
export async function loadNotifications(m: { email: string; workspace: string; hideContacts?: boolean }, nowMs = Date.now()): Promise<{ items: NotifyItem[]; mark: ReadMark }> {
  const since = new Date(nowMs - NOTIFY_DAYS * 86_400_000).toISOString()
  const { data, error } = await supabase.from('chat_logs').select('role, message')
    .eq('session_id', notifySession(m.workspace, m.email)).eq('site_id', REMINDER_SITE)
    .in('role', [CRM_NOTIFY_ROLE, CRM_NOTIFY_READ_ROLE])
    .gte('created_at', since).order('created_at', { ascending: false }).limit(NOTIFY_ROW_LIMIT)
  if (error) throw new Error(error.message)
  return foldNotifications(data ?? [], { nowMs, scrub: m.hideContacts ? (s) => scrubText(s) ?? '' : null })
}

export async function writeReadMark(m: { email: string; workspace: string }, mark: ReadMark): Promise<string | null> {
  const { error } = await supabase.from('chat_logs').insert({
    site_id: REMINDER_SITE, session_id: notifySession(m.workspace, m.email), role: CRM_NOTIFY_READ_ROLE, message: JSON.stringify(mark),
  })
  return error?.message ?? null
}
