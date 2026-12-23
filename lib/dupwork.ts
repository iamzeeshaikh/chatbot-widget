// The run behind lib/dupworkcore.ts: tell the lead's owner and the colleague
// who wrote from Gmail, once per sender per lead per day, write the note on the
// lead once per colleague, and keep the ledger. Packaging + ZeeDesk only.
import { supabase } from './supabase'
import { REMINDER_SITE } from './reminders'
import { sendPushToMember } from './push'
import { storedMemberNames } from './membername'
import { agentDisplayName } from './agentname'
import { HARDCODED_ACCOUNTS, hideContactsEmails } from './auth'
import { scrubText } from './pii'
import { writeControlRow } from './leadrecord'
import { CRM_NOTE_ROLE, type CrmNoteEntry } from './crm'
import { siteWorkspace, workspaceKind, type Workspace } from './workspaces'
import { DUP_ROLE, DUP_SESSION, DUP_NOTE_AUTHOR, dupDay, dupNote, dupNotices, dupSkip, parseDupRow, dupSenderInNote, type DupNotice, type DupWorkRow } from './dupworkcore'

/** The ledger since `sinceMs`. One small read. */
export async function dupLedger(sinceMs: number): Promise<DupWorkRow[]> {
  const { data, error } = await supabase.from('chat_logs').select('message')
    .eq('site_id', REMINDER_SITE).eq('session_id', DUP_SESSION).eq('role', DUP_ROLE)
    .gte('created_at', new Date(sinceMs).toISOString()).order('created_at', { ascending: true }).limit(2000)
  if (error) throw new Error(error.message)
  return (data ?? []).map((r) => parseDupRow(r.message)).filter((r): r is DupWorkRow => !!r)
}

async function customerLabel(lead: string, fallback: string): Promise<string> {
  try {
    if (lead.startsWith('quote-')) {
      const { data } = await supabase.from('leads').select('name').eq('id', lead.slice(6)).maybeSingle()
      const n = String(data?.name ?? '').trim()
      if (n) return n
    }
  } catch { /* the address will do */ }
  return fallback.trim()
}

/** Is this address a member (or the built-in account) of the workspace? A shared mailbox is not. */
async function isMemberOf(email: string, ws: Workspace): Promise<boolean> {
  if (HARDCODED_ACCOUNTS.some((a) => a.email === email && a.workspace === ws)) return true
  const { data } = await supabase.from('members').select('email').eq('workspace', ws).ilike('email', email).limit(1)
  return !!data?.length
}

export interface DupWorkOutcome {
  raised: boolean
  why?: string
  note?: boolean
  owner?: { to: string; devices: number; email?: boolean; unreachable?: string }
  sender?: { to: string; devices: number; email?: boolean; unreachable?: string }
}

async function tell(n: DupNotice, ws: Workspace, hidden: Set<string> | null): Promise<{ to: string; devices: number; email?: boolean; unreachable?: string }> {
  let devices = 0
  // The push is scrubbed for a member who may not see contacts (lib/push.ts),
  // and listed under their bell (lib/notify.ts).
  try { devices = await sendPushToMember(n.to, ws, { title: n.title, body: n.body, url: n.url, tag: n.tag, sticky: true }) } catch { /* the inbox note still goes */ }
  // And a note in their own inbox: whoever works from Gmail sees it there.
  try {
    const mask = hidden === null || hidden.has(n.to)
    const { emailFallback } = await import('./oppalertsweep')
    const mail = await emailFallback({ to: n.to, title: mask ? (scrubText(n.title) ?? '') : n.title, body: mask ? (scrubText(n.body) ?? '') : n.body, url: n.url }, true, ws)
    return { to: n.to, devices, ...mail }
  } catch (e) {
    return { to: n.to, devices, unreachable: e instanceof Error ? e.message : String(e) }
  }
}

/** The note on the lead, once per colleague (any day). */
async function noteOnce(lead: string, siteId: string, owner: string, sender: string): Promise<boolean> {
  const { data } = await supabase.from('chat_logs').select('message').eq('session_id', lead).eq('role', CRM_NOTE_ROLE)
    .like('message', '%has also emailed this customer from Gmail%').limit(50)
  for (const r of data ?? []) {
    try { if (dupSenderInNote(JSON.parse(r.message)?.body) === sender) return false } catch { /* skip */ }
  }
  const note: CrmNoteEntry = { id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, author: DUP_NOTE_AUTHOR, at: new Date().toISOString(), body: dupNote(owner, sender) }
  const { error } = await writeControlRow({ sessionId: lead, siteId, role: CRM_NOTE_ROLE, message: JSON.stringify(note) })
  return !error
}

/**
 * A colleague emailed, from Gmail, the customer of a lead that belongs to
 * somebody else. Never throws; never touches the lead's owner. `dryRun` runs
 * every check and writes and sends nothing.
 */
export async function raiseDupWork(p: { lead: string; siteId: string; owner: string | null | undefined; sender: string; customer: string; now?: number; dryRun?: boolean }): Promise<DupWorkOutcome> {
  try {
    const ws = siteWorkspace(p.siteId)
    if (!ws || workspaceKind(ws) !== 'packaging') return { raised: false, why: 'not a packaging or ZeeDesk lead' }
    const now = p.now ?? Date.now()
    const day = dupDay(now)
    const rows = await dupLedger(now - 2 * 86_400_000)
    const why = dupSkip({ owner: p.owner, sender: p.sender, rows, lead: p.lead, day })
    if (why) return { raised: false, why }
    const owner = String(p.owner).trim().toLowerCase(), sender = p.sender.trim().toLowerCase()
    if (!(await isMemberOf(sender, ws))) return { raised: false, why: 'the sender is not a member (a shared mailbox)' }
    if (p.dryRun) return { raised: true, why: 'dry run: nothing written or sent' }
    // The ledger row first: it is the gate, so a second run a moment later is silent.
    const row: DupWorkRow = { lead: p.lead, siteId: p.siteId, sender, owner, at: new Date(now).toISOString(), day }
    const { error } = await supabase.from('chat_logs').insert({ site_id: REMINDER_SITE, session_id: DUP_SESSION, role: DUP_ROLE, message: JSON.stringify(row) })
    if (error) return { raised: false, why: `ledger: ${error.message}` }
    const note = await noteOnce(p.lead, p.siteId, owner, sender).catch(() => false)
    const names = await storedMemberNames().catch(() => new Map<string, string>())
    const nameOf = (e: string) => names.get(e) || agentDisplayName(e)
    const n = dupNotices({ lead: p.lead, owner, sender, ownerName: nameOf(owner), senderName: nameOf(sender), customer: await customerLabel(p.lead, p.customer), desk: ws === 'zeedesk' ? 'ZeeDesk' : 'ZeeOps' })
    let hidden: Set<string> | null
    try { hidden = await hideContactsEmails(ws) } catch { hidden = null }
    const [o, s] = await Promise.all([tell(n.owner, ws, hidden), tell(n.sender, ws, hidden)])
    return { raised: true, note, owner: o, sender: s }
  } catch (e) {
    console.error('[dup-work] alert failed (non-fatal):', e instanceof Error ? e.message : e)
    return { raised: false, why: e instanceof Error ? e.message : String(e) }
  }
}
