// "Move their open leads" for an agent who is off for new leads (ported from
// WizPack's lib/leavemove.ts, without its teams). ADMIN-TRIGGERED ONLY: no
// cron, no automatic move when the switch is flipped.
//
// Open = the agent is the CURRENT owner, the stage is not Won and not a dead
// stage, and the lead is not marked not-a-lead. They go to the other bot
// agents of the same workspace who are taking new leads, spread evenly
// (lib/agentoffcore.ts planMove), a chat lead and its quote twin together.
// Each move writes the ordinary `assignment` row — the very row setAssignment
// (lib/assignment.ts) writes for the owner route and the bulk bar, so the
// record's timeline shows "Assigned to X" — plus a CRM note naming who moved
// it and why. Writes run in waves of BULK_CONCURRENCY. Tasks stay where they
// are (setAssignment does not move them either). Nobody is emailed or pushed.
// Server only.

import { followTasksToOwner } from './taskfollow'
import { supabase, fetchAllPagesSerial, warnIfCapped } from './supabase'
import { ASSIGNMENT_ROLE } from './assignment'
import { currentStateForIds } from './leadstate'
import { CRM_NOTE_ROLE, CRM_CLOSED_STAGES, CRM_NOT_A_LEAD_ROLE, type CrmNoteEntry } from './crm'
import { parseNotALead } from './notalead'
import { LEAD_CAPTURE_ROLE, parseLeadCapture } from './leadtracking'
import { CONTACT_ROLE, parseContact } from './visitor'
import { isQuoteSessionId } from './quoteintake'
import { writeControlRow } from './leadrecord'
import { chunks, BULK_CONCURRENCY } from './bulk'
import { workspaceSites, type Workspace } from './workspaces'
import { botAgentsFor } from './quotebot'
import { loadAgentOff, isOffAt, planMove, type MoveLead, type MoveReceiver } from './agentoff'

/** How far back an assignment row is read: a lead given to the agent longer ago than this is not moved. */
export const OPEN_WINDOW_DAYS = 180
const ROW_CAP = 50_000
/**
 * Leads moved per press. An agent can hold 1,300+ open leads; moving them all
 * in one request is ~2,500 inserts against a Micro Postgres during work hours
 * and would outrun the route's time limit. The preview shows the whole split;
 * each press moves the next batch and says how many remain.
 */
export const MOVE_BATCH = 300

export interface MoveResult {
  person: string
  dry: boolean
  /** Open leads found (records, a chat and its quote twin counting as two). */
  open: number
  /** Leads (groups) planned or moved. */
  moved: { lead: string; ids: string[]; siteId: string; to: string }[]
  skipped: { lead: string; why: string }[]
  perMember: Record<string, number>
  receivers: string[]
  /** Leads still to move after this press (0 on a preview). */
  remaining: number
  errors: string[]
}

/** Every session of this workspace whose CURRENT owner is `email` and that is still open. */
export async function openLeadsOf(email: string, ws: Workspace): Promise<{ id: string; siteId: string }[]> {
  const me = email.trim().toLowerCase()
  const sites = workspaceSites(ws)
  if (!sites.length) return []
  const rows = await fetchAllPagesSerial<{ session_id: string; site_id: string }>(() => supabase.from('chat_logs').select('session_id, site_id')
    // Windowed on created_at (indexed): a role filter alone scans the whole table.
    .gte('created_at', new Date(Date.now() - OPEN_WINDOW_DAYS * 86_400_000).toISOString())
    .eq('role', ASSIGNMENT_ROLE).eq('message', me).in('site_id', sites)
    .order('created_at', { ascending: true }).order('id', { ascending: true }), ROW_CAP)
  warnIfCapped('agent-off move: assignments', rows.length, ROW_CAP)
  const site = new Map<string, string>()
  for (const r of rows) site.set(r.session_id, r.site_id)
  const ids = [...site.keys()]
  const state = await currentStateForIds(ids)
  const owned = ids.filter((id) => {
    const s = state.get(id)
    return !!s && (s.owner ?? '').trim().toLowerCase() === me && !(CRM_CLOSED_STAGES as readonly string[]).includes(s.stage)
  })
  // Not-a-lead marks for just these sessions (newest row per session wins).
  const marked = new Set<string>()
  for (const part of chunks(owned, 100)) {
    const marks = await fetchAllPagesSerial<{ session_id: string; message: string }>(() => supabase.from('chat_logs').select('session_id, message')
      .in('session_id', part).eq('role', CRM_NOT_A_LEAD_ROLE)
      .order('created_at', { ascending: true }).order('id', { ascending: true }), ROW_CAP)
    for (const r of marks) {
      const m = parseNotALead(r.message)
      if (!m) continue
      if (m.spam) marked.add(r.session_id); else marked.delete(r.session_id)
    }
  }
  return owned.filter((id) => !marked.has(id)).map((id) => ({ id, siteId: site.get(id)! }))
}

export async function moveOpenLeads(opts: { email: string; ws: Workspace; by: string; dry: boolean; now?: Date }): Promise<MoveResult> {
  const now = opts.now ?? new Date()
  const person = opts.email.trim().toLowerCase()
  const out: MoveResult = { person, dry: opts.dry, open: 0, moved: [], skipped: [], perMember: {}, receivers: [], remaining: 0, errors: [] }

  // Who may receive: the workspace's other bot agents who are taking new leads
  // and are members of this workspace (their site list decides which leads).
  const [off, membersRes] = await Promise.all([
    loadAgentOff(true),
    supabase.from('members').select('email, assigned_sites').eq('workspace', opts.ws),
  ])
  if (membersRes.error) throw new Error(membersRes.error.message)
  const sitesOf = new Map((membersRes.data ?? []).map((m) => [String(m.email).trim().toLowerCase(), (m.assigned_sites as string[] | null) ?? []]))
  const receivers: MoveReceiver[] = botAgentsFor(opts.ws)
    .map((a) => a.toLowerCase())
    .filter((a) => a !== person && !isOffAt(off, a, now) && sitesOf.has(a))
    .map((a) => ({ email: a, sites: sitesOf.get(a)! }))
  out.receivers = receivers.map((r) => r.email)

  const open = await openLeadsOf(person, opts.ws)
  out.open = open.length
  const siteOf = new Map(open.map((o) => [o.id, o.siteId]))

  // A chat lead and its quote twin go together: same site, same customer email
  // (the chat's newest lead_capture email, else its contact email; the quote's
  // leads.email) — the match lib/leadtier.ts siblingSession makes, done in
  // batches over just these leads (one lookup per lead took ~50s for 1,300).
  const groupOf = await twinGroups(open)
  const leads: MoveLead[] = [...groupOf.keys()].map((k) => ({ key: k, siteId: siteOf.get(k)! }))
  const plan = planMove(leads, receivers, person)

  const work: MoveResult['moved'] = []
  for (const p of plan) {
    if (!p.to) { out.skipped.push({ lead: p.key, why: receivers.length ? 'nobody taking new leads works this site' : 'no other agent is taking new leads' }); continue }
    work.push({ lead: p.key, ids: groupOf.get(p.key)!, siteId: siteOf.get(p.key)!, to: p.to })
  }

  if (opts.dry) {
    for (const w of work) { out.moved.push(w); out.perMember[w.to] = (out.perMember[w.to] ?? 0) + 1 }
    return out
  }
  const batch = work.slice(0, MOVE_BATCH)
  out.remaining = work.length - batch.length
  for (const wave of chunks(batch, BULK_CONCURRENCY)) {
    await Promise.all(wave.map(async (w) => {
      try {
        // The same row setAssignment writes; written here so a failure is reported.
        for (const id of w.ids) {
          const r = await writeControlRow({ sessionId: id, siteId: w.siteId, role: ASSIGNMENT_ROLE, message: w.to })
          if (r.error) throw new Error(r.error)
          // The lead's open owner-tasks go with it (lib/taskfollow.ts).
          await followTasksToOwner(id, w.siteId, w.to)
        }
        const note: CrmNoteEntry = {
          id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, author: opts.by, at: new Date().toISOString(),
          body: `Moved from ${person} (off for new leads) to ${w.to} by ${opts.by}: their open leads were shared evenly across the agents taking new leads.`,
        }
        await writeControlRow({ sessionId: w.lead, siteId: w.siteId, role: CRM_NOTE_ROLE, message: JSON.stringify(note) })
        out.moved.push(w)
        out.perMember[w.to] = (out.perMember[w.to] ?? 0) + 1
      } catch (e) { out.errors.push(`${w.lead}: ${e instanceof Error ? e.message : String(e)}`) }
    }))
  }
  return out
}

/** Group open leads so a chat and its quote twin (both this agent's, same site + email) move together. Keyed by the chat id. */
async function twinGroups(open: { id: string; siteId: string }[]): Promise<Map<string, string[]>> {
  const chats = open.filter((o) => !isQuoteSessionId(o.id))
  const quotes = open.filter((o) => isQuoteSessionId(o.id))
  const key = (site: string, email: string) => `${site}|${email.trim().toLowerCase()}`
  // Quote side: leads.email by id.
  const quoteByKey = new Map<string, string>()
  for (const part of chunks(quotes, 200)) {
    const { data, error } = await supabase.from('leads').select('id, site_id, email').in('id', part.map((q) => q.id.slice('quote-'.length)))
    if (error) throw new Error(error.message)
    for (const l of data ?? []) {
      const e = String(l.email ?? '').trim()
      const k = e ? key(String(l.site_id), e) : ''
      if (k && !quoteByKey.has(k)) quoteByKey.set(k, `quote-${l.id}`)
    }
  }
  // Chat side: newest lead_capture email, else newest contact email.
  const chatEmail = new Map<string, { capture?: string; contact?: string }>()
  for (const part of chunks(chats, 100)) {
    const rows = await fetchAllPagesSerial<{ session_id: string; role: string; message: string }>(() => supabase.from('chat_logs')
      .select('session_id, role, message').in('session_id', part.map((c) => c.id)).in('role', [LEAD_CAPTURE_ROLE, CONTACT_ROLE])
      .order('created_at', { ascending: true }).order('id', { ascending: true }), ROW_CAP)
    for (const r of rows) {
      const cur = chatEmail.get(r.session_id) ?? {}
      const e = r.role === LEAD_CAPTURE_ROLE ? parseLeadCapture(r.message)?.email : parseContact(r.message).email
      if (e) { if (r.role === LEAD_CAPTURE_ROLE) cur.capture = e; else cur.contact = e }
      chatEmail.set(r.session_id, cur)
    }
  }
  const out = new Map<string, string[]>()
  const used = new Set<string>()
  for (const c of chats) {
    const em = chatEmail.get(c.id)
    const e = em?.capture || em?.contact
    const twin = e ? quoteByKey.get(key(c.siteId, e)) : undefined
    if (twin && !used.has(twin)) { used.add(twin); out.set(c.id, [c.id, twin]) } else out.set(c.id, [c.id])
  }
  for (const q of quotes) if (!used.has(q.id)) out.set(q.id, [q.id])
  return out
}
