// Assembles the full lead record shown at /leads/[id].
//
// Nothing here is new state: the record is MERGED from data the system already
// keeps — chat_logs messages, the lead_capture / contact / assignment /
// lead_status control rows, the leads table (quote + checkout emails), and the
// active_visitors row — plus the crm_* control rows this page writes.
//
// The record id IS the conversation id used everywhere else in the dashboard,
// so /leads/<session-id> works for links that already exist. Email-only leads
// (custom quote / checkout) have no chat session, so they use the same
// synthetic `quote-<leadId>` id the Billing tab already gives them.

import { supabase, fetchAllPages } from './supabase'
import { canAccessSite, memberSites, type Member } from './auth'
import { asUtcIso, CONTACT_ROLE, parseContact, TAGS_ROLE, parseTags } from './visitor'
import { LEAD_CAPTURE_ROLE, parseLeadCapture } from './leadtracking'
import { LEAD_STATUS_ROLE, parseLeadStatus } from './leadstatus'
import { ASSIGNMENT_ROLE } from './assignment'
import { REPLY_AUTHOR_ROLE, parseReplyAuthor } from './replyauthor'
import { parseAttachment, type AttachmentInfo } from './attachment'
import { isQuoteSessionId, quoteSessionId, stripQuoteTag, isCheckoutLeadMessage, isQuoteLeadMessage, leadSource, isOutboundCallLeadMessage } from './quoteintake'
import { canSeeAllLeads, visibleToMember } from './teamlead'
import { isOwnLeadsOnly, ownedSessions } from './ownleads'
import { getAssignment } from './assignment'
import { digitsOnly, samePhone } from './identity'
import { workspaceSites, hasFeature, type WorkspaceFeature, defaultOwnerForSite, siteWorkspace } from './workspaces'
import {
  CRM_STAGE_ROLE, CRM_NOTE_ROLE, CRM_FIELD_ROLE, CRM_VALUE_ROLE,
  parseCrmStage, parseCrmNote, parseCrmField, parseCrmValue,
  stageFromLeadStatus, deriveFollowUps, DEFAULT_CURRENCY,
  type CrmStage, type CrmNoteEntry, type CrmCurrency, type FollowUpSummary,
} from './crm'
import {
  CRM_TASK_ROLE, parseCrmTask, byDueAsc, byCompletedDesc, type CrmTaskEntry,
} from './tasks'
import { CRM_EMAIL_ROLE, parseCrmEmail as parseCrmEmailRich, type CrmEmailEntry } from './crmemail'
import { sanitizeHtmlBasic } from './richtext'
import { CRM_WA_IN_ROLE, CRM_WA_OUT_ROLE, CRM_CALL_ROLE } from './crm'
import { CRM_EMAIL_OPEN_ROLE, parseCrmEmailOpen } from './emailtrack'
import { cachedLineType, whatsAppStateFrom, type WhatsAppStatus } from './whatsappstatus'
import { parseNotALead, type NotALeadMark } from './notalead'
import { foldDrafts, type BotDraft } from './botdraft'
import { currentSender } from './leadsender'
import { googleConfig } from './gmail'

import { CRM_NOT_A_LEAD_ROLE } from './crm'
import { phoneKey } from './identity'
import { parseCall, callDurationLabel, isManualCallOutcome, MANUAL_CALL_OUTCOMES, type CallEntry } from './call'
import { MISSED_CALL_STATUS, MISSED_WINDOW_DAYS, missedCallsApply, openMissedCall } from './missedcallcore'
import { parseWaMessage, waDeliveryLabel, waErrorHint, isBotWaRow, type WaMessage } from './whatsapp'
import {
  CRM_EMAIL_IN_ROLE, CRM_EMAIL_READ_ROLE, parseCrmEmailIn, parseCrmEmailRead,
  type CrmEmailInEntry, splitQuoted } from './emailreply'
import { signAttachments, type EmailAttachment } from './emailattach'
import { dialableFor } from './identity'
import { SITE_DOMAINS } from './sitedomains'
import { canSeeContacts, maskEmail, maskPhone, scrubText, HIDDEN_EMAIL, HIDDEN_PHONE } from './pii'
import { payLinksInRows, redactLinks } from './paylink'

const PUBLIC_BASE = (process.env.NEXT_PUBLIC_BASE_URL || 'https://chat.zeeops.dev').replace(/\/$/, '')

export type LeadKind = 'chat' | 'quote' | 'checkout' | 'call' | 'whatsapp' | 'reorder'

export interface TimelineEvent {
  id: string
  at: string
  kind: 'created' | 'message' | 'note' | 'stage' | 'assign' | 'attachment' | 'field' | 'value' | 'task' | 'email' | 'email_in' | 'wa_out' | 'wa_in' | 'call'
  group: 'messages' | 'notes' | 'stage' | 'system' | 'tasks'
  actor: string
  title: string
  body?: string
  stage?: CrmStage
  attachment?: AttachmentInfo
  noteId?: string
  editedAt?: string
  /** Set on `task` events so the timeline can badge them by type. */
  taskType?: CrmTaskEntry['type']
  taskDone?: boolean
  /** Set on `email` events — the full sent message, expandable in the timeline. */
  email?: CrmEmailEntry
  /** Set on `email_in` events — the customer's reply. */
  inbound?: CrmEmailInEntry
  /** Set on `wa_out` / `wa_in` events — the WhatsApp message. */
  wa?: WaMessage
  /** Set on `call` events. */
  call?: CallEntry
  /** Set on `call` events that live on a RELATED lead (same person, matched on
   *  contact) — the id whose /call/recording endpoint can actually serve the
   *  audio, since the sid is checked against that lead's own rows. */
  callLeadId?: string
  /** True while nobody has opened this reply. */
  unread?: boolean
  /** Signed, short-lived links for files on an email event. */
  files?: { name: string; mime: string; size: number; url: string | null }[]
}

export interface RelatedLead {
  id: string
  siteId: string
  siteName: string
  name: string | null
  email: string | null
  phone: string | null
  at: string
  kind: LeadKind
  matchedOn: 'email' | 'phone'
}

export interface LeadRecord {
  id: string
  siteId: string
  siteName: string
  kind: LeadKind
  sourceLabel: string
  hasConversation: boolean
  contact: { name: string; email: string; phone: string }
  captured: { name: string; email: string; phone: string }
  /** True when the LAST WhatsApp message on this lead is the customer's — the
   *  same "waiting on you" rule the conversations list uses for chats. It
   *  clears itself the moment an agent replies, so nothing has to be marked
   *  read. */
  waAwaitingReply?: boolean
  /** Set when somebody has marked this "not a lead" — a supplier pitch, a
   *  duplicate, a mistake. The record still opens; it just stops counting. */
  notALead?: NotALeadMark
  /** The quote bot's email waiting for an agent to send (lib/botdraft.ts). */
  botDraft?: BotDraft | null
  /** Whether this number is reachable on WhatsApp, as far as anything can tell.
   *  WhatsApp offers no way to test a number without messaging it, so this is
   *  assembled from what already happened — see lib/whatsappstatus.ts. */
  whatsapp?: WhatsAppStatus
  /** True when this viewer may not see the address or number (see lib/pii.ts).
   *  The values above are already masked; this only tells the UI to stop
   *  rendering them as mailto:/tel: links nobody can use. */
  contactsHidden?: boolean
  /** True when this viewer's email can only go to the lead itself — every
   *  non-admin. The server enforces it either way; this stops the composer
   *  offering a To box whose contents would be silently replaced. */
  recipientLocked?: boolean
  overriddenFields: string[]
  owner: string | null
  stage: CrmStage
  stageBy: string
  stageAt: string | null
  value: { estimated: number | null; won: number | null; currency: CrmCurrency }
  followUps: FollowUpSummary
  createdAt: string | null
  firstSeenAt: string | null
  lastActivityAt: string | null
  lastContactedAt: string | null
  /** Packaging + ZeeDesk: the newest unanswered inbound call (last 60 days)
   *  nobody has called back yet — placing a call or "Log a call" clears it. */
  missedCall?: { at: string; kind: 'missed' | 'voicemail' } | null
  /** When the customer last emailed back, if ever. */
  lastReplyAt: string | null
  /** Replies nobody has opened yet — what makes a lead "waiting on us". */
  unreadReplies: number
  country: string | null
  referrer: string | null
  tags: string[]
  quoteMessage: string | null
  notes: CrmNoteEntry[]
  /** Still open, soonest due first. */
  openTasks: CrmTaskEntry[]
  /** Most recently finished first, for the collapsed "done" list. */
  doneTasks: CrmTaskEntry[]
  attachments: (AttachmentInfo & { at: string; by: string })[]
  related: RelatedLead[]
  timeline: TimelineEvent[]
  assignableMembers: string[]
  /** Sites this lead may be moved to (form/phone leads only; empty for chats). */
  siteChoices: { id: string; name: string }[]
  messageCount: number
}

interface LogRow {
  id?: number | string
  session_id: string
  site_id: string
  role: string
  message: string
  created_at: string
}

interface LeadRow {
  id: string
  site_id: string
  name: string | null
  email: string | null
  phone: string | null
  message: string | null
  created_at: string
}

// ── Site resolution ──────────────────────────────────────────────────────────
// A record's site decides who may see it, so this must never guess. A chat
// record takes its site from its own chat_logs rows; an email-only record takes
// it from the leads row its synthetic id points at.
export async function resolveLeadSite(id: string): Promise<{ siteId: string; lead: LeadRow | null } | null> {
  if (isQuoteSessionId(id)) {
    const leadId = id.slice('quote-'.length)
    if (!leadId) return null
    const { data } = await supabase
      .from('leads')
      .select('id, site_id, name, email, phone, message, created_at')
      .eq('id', leadId)
      .maybeSingle()
    return data?.site_id ? { siteId: data.site_id, lead: data as LeadRow } : null
  }
  const { data } = await supabase
    .from('chat_logs')
    .select('site_id')
    .eq('session_id', id)
    .limit(1)
    .maybeSingle()
  return data?.site_id ? { siteId: data.site_id, lead: null } : null
}

const AGENT_LABEL = (email: string) => (email === 'zeeops-bot' ? 'Quote bot' : email ? email.split('@')[0] : 'Agent')

// Every /api/leads route funnels through this: the record must exist AND belong
// to a site this member is allowed to see. Hiding the link is not enough —
// a standard member typing the id of another site's lead must be refused here.
export type LeadAccess =
  | { ok: true; member: Member; siteId: string }
  | { ok: false; status: 401 | 403 | 404 }

// `feature` is the workspace gate (lib/workspaces.ts). Passing it here rather
// than repeating the check in each handler is what keeps a multi-verb route
// (tasks has POST/PATCH/DELETE, email has its own set) from gating three of
// four by accident. Packaging carries every feature, so this is a no-op there.
export async function guardLeadAccess(
  member: Member | null, id: string, feature?: WorkspaceFeature,
): Promise<LeadAccess> {
  if (!member) return { ok: false, status: 401 }
  if (feature && !hasFeature(member.workspace, feature)) return { ok: false, status: 403 }
  if (!id) return { ok: false, status: 404 }
  const resolved = await resolveLeadSite(id)
  if (!resolved) return { ok: false, status: 404 }
  if (!canAccessSite(member, resolved.siteId)) return { ok: false, status: 403 }

  // ── Whose lead is it ──────────────────────────────────────────────────────
  // Site access says which BUSINESS a member works; this says which of its
  // leads are theirs. An ordinary agent gets their own plus the unassigned
  // pool; an admin or a team lead gets everything.
  //
  // Enforced HERE rather than only in the lists, because this guard is what
  // every /api/leads/[id]/* route runs — reading the record, emailing, calling,
  // WhatsApp, notes, stage. A filter applied only to a list is a filter that
  // stops the moment somebody has the id.
  if (!(await canSeeAllLeads(member))) {
    const owner = (await getAssignment(id)) ?? defaultOwnerForSite(resolved.siteId)
    if (!visibleToMember(owner, member.email, false, isOwnLeadsOnly(member))) return { ok: false, status: 403 }
  }
  return { ok: true, member, siteId: resolved.siteId }
}

// Append a CRM control row. `at` may be shared by two rows on purpose (see the
// stage endpoint) — chat_logs.created_at is settable on insert.
export async function writeControlRow(
  opts: { sessionId: string; siteId: string; role: string; message: string; at?: string },
): Promise<{ error: string | null }> {
  const { error } = await supabase.from('chat_logs').insert({
    site_id: opts.siteId,
    session_id: opts.sessionId,
    role: opts.role,
    message: opts.message,
    ...(opts.at ? { created_at: opts.at } : {}),
  })
  return { error: error?.message ?? null }
}

// ── The record ───────────────────────────────────────────────────────────────
/**
 * The lead's REAL email address, for the server to send to.
 *
 * Needed because an agent who may not see contacts is served a masked address,
 * so the recipient the browser posts back is "•••••• hidden" — the send has to
 * resolve the real one here rather than trust the request. That is the whole
 * point: the CRM can email someone the agent cannot read the address of.
 */
/**
 * Answering a reply is what "I have seen this" means.
 *
 * The unread badge says AWAITING YOUR REPLY, and it used to survive the reply —
 * it only cleared when somebody expanded the message on the timeline, so a lead
 * you had already answered went on nagging. Sending now marks the inbound
 * messages ON THAT THREAD read.
 *
 * Deliberately scoped to the thread, not the whole lead: a second conversation
 * with the same customer can be genuinely unanswered, and clearing it because
 * you replied to a different one would hide real work. Append-only like every
 * read marker, so the audit trail keeps who cleared it and when.
 */
/** The lead's REAL phone number, for the server to message. Same reasoning as
 *  leadRecipient: an agent who may not see it still has to be able to use it. */
export async function leadPhone(id: string): Promise<string | null> {
  const resolved = await resolveLeadSite(id)

  // The SAME precedence loadLeadRecord and leadRecipient use — a manual
  // override beats the contact row, which beats the capture, which beats the
  // leads row.
  //
  // This used to return the leads row FIRST and never read crm_field at all,
  // which is the email bug over again in the telephony half: an agent who
  // added a customer's number by hand (or corrected a wrong one) saw it on the
  // record and was then told "this lead has no phone number on file" when they
  // pressed call — and on a lead whose leads row held a number, the call went
  // to the OLD one. Reported by the packaging agent on 25 Sep 2026.
  const { data } = await supabase.from('chat_logs')
    .select('role, message, created_at')
    .eq('session_id', id)
    .in('role', [CONTACT_ROLE, LEAD_CAPTURE_ROLE, CRM_FIELD_ROLE])
    .order('created_at', { ascending: true })

  let contactPhone = ''
  let capturePhone = ''
  let override = ''
  for (const r of data ?? []) {
    if (r.role === CONTACT_ROLE) {
      const c = parseContact(r.message); if (c.phone) contactPhone = c.phone
    } else if (r.role === LEAD_CAPTURE_ROLE) {
      const c = parseLeadCapture(r.message); if (c?.phone) capturePhone = c.phone
    } else {
      const f = parseCrmField(r.message)
      if (f?.field === 'phone') override = f.value      // '' clears it on purpose
    }
  }

  // Through phoneFromText at the one place every caller gets a number from:
  // call, the softphone's connect/dial webhooks, WhatsApp, the WhatsApp check
  // and the payment link all use this, and all of them need something Twilio
  // can dial — not "(optional): 6154306952", which is what one lead held.
  // A .co.uk site's customers write UK national numbers (see dialableFor).
  const uk = /\.co\.uk$/i.test(SITE_DOMAINS[resolved?.siteId ?? ''] ?? '')
  return dialableFor(override || contactPhone || capturePhone || resolved?.lead?.phone || '', uk)
}

export async function markThreadRepliesRead(
  id: string, siteId: string, threadId: string | null | undefined, by: string,
): Promise<number> {
  if (!threadId) return 0
  const { data } = await supabase.from('chat_logs')
    .select('role, message')
    .eq('session_id', id)
    .in('role', [CRM_EMAIL_IN_ROLE, CRM_EMAIL_READ_ROLE])
    .order('created_at', { ascending: true })

  const inbound = new Map<string, string>()   // gmailId -> threadId
  const read = new Set<string>()
  for (const r of data ?? []) {
    if (r.role === CRM_EMAIL_IN_ROLE) {
      const e = parseCrmEmailIn(r.message)
      if (e) inbound.set(e.gmailId, e.threadId)
    } else {
      const rd = parseCrmEmailRead(r.message)
      if (rd) read.add(rd.gmailId)
    }
  }

  const at = new Date().toISOString()
  let marked = 0
  for (const [gmailId, thread] of inbound) {
    if (thread !== threadId || read.has(gmailId)) continue
    await writeControlRow({
      sessionId: id, siteId, role: CRM_EMAIL_READ_ROLE, at,
      message: JSON.stringify({ gmailId, by, at }),
    })
    marked++
  }
  return marked
}

export async function leadRecipient(id: string): Promise<string | null> {
  const resolved = await resolveLeadSite(id)

  // The SAME precedence loadLeadRecord uses, and it has to be: a manual
  // override beats the contact row, which beats the capture, which beats the
  // leads row.
  //
  // This used to read the leads row first and never look at crm_field at all,
  // so a lead whose address an admin had typed in by hand showed that address
  // on the record — badged "edited" — and then refused to send to it, saying
  // the lead had no address on file. Two reads of the same value disagreeing
  // is the bug; one fold is the fix.
  const { data } = await supabase.from('chat_logs')
    .select('role, message, created_at')
    .eq('session_id', id)
    .in('role', [CONTACT_ROLE, LEAD_CAPTURE_ROLE, CRM_FIELD_ROLE])
    .order('created_at', { ascending: true })

  let contactEmail = ''
  let captureEmail = ''
  let override = ''
  for (const r of data ?? []) {
    if (r.role === CONTACT_ROLE) {
      const c = parseContact(r.message); if (c.email) contactEmail = c.email
    } else if (r.role === LEAD_CAPTURE_ROLE) {
      const c = parseLeadCapture(r.message); if (c?.email) captureEmail = c.email
    } else {
      const f = parseCrmField(r.message)
      if (f?.field === 'email') override = f.value
    }
  }
  const email = override || contactEmail || captureEmail || resolved?.lead?.email || ''
  return email.trim() || null
}

export async function loadLeadRecord(member: Member, id: string): Promise<LeadRecord | null> {
  const resolved = await resolveLeadSite(id)
  if (!resolved) return null
  const { siteId } = resolved
  if (!canAccessSite(member, siteId)) return null
  // A sent email keeps its tables and colours on a packaging or ZeeDesk record
  // (lib/richtext.ts); a sports record shows it exactly as it always did.
  const basicMail = siteWorkspace(siteId) === 'sports'
  const parseCrmEmail = (message: string): CrmEmailEntry | null => {
    const e = parseCrmEmailRich(message)
    if (e?.html && basicMail) e.html = sanitizeHtmlBasic(e.html)
    return e
  }

  const [logs, siteRes, visRes, membersRes] = await Promise.all([
    // A single conversation is small; paging keeps a pathological one (a bot
    // loop, a months-long thread) from being silently truncated at 1000 rows.
    fetchAllPages<LogRow>(
      () => supabase
        .from('chat_logs')
        .select('id, session_id, site_id, role, message, created_at')
        .eq('session_id', id)
        .order('created_at', { ascending: true }),
      5000),
    supabase.from('sites').select('site_id, name').eq('site_id', siteId).maybeSingle(),
    supabase.from('active_visitors').select('created_at, country, page_url').eq('session_id', id).maybeSingle(),
    supabase.from('members').select('email, role, assigned_sites').eq('workspace', member.workspace),
  ])

  const siteName = siteRes.data?.name ?? siteId

  // ── Control-row state (newest row of each role wins) ───────────────────────
  let capture = { name: '', email: '', phone: '' }
  let capturedAt: string | null = null
  let capturedManual = false
  let contact = { name: '', email: '', phone: '' }
  let owner: string | null = null
  let tags: string[] = []
  let stage: CrmStage | null = null
  let stageBy = ''
  let stageAt: string | null = null
  let value = { estimated: null as number | null, won: null as number | null, currency: DEFAULT_CURRENCY as CrmCurrency }
  const overrides = new Map<string, string>()
  const notesById = new Map<string, CrmNoteEntry>()
  const tasksById = new Map<string, CrmTaskEntry>()
  const emailsSent: CrmEmailEntry[] = []
  // emailId → first open + count, folded before the sent rows are read.
  const opens = new Map<string, { at: string; n: number }>()
  for (const row of logs) {
    if (row.role !== CRM_EMAIL_OPEN_ROLE) continue
    const o = parseCrmEmailOpen(row.message)
    if (!o) continue
    const prev = opens.get(o.emailId)
    opens.set(o.emailId, { at: prev && prev.at < o.at ? prev.at : o.at, n: (prev?.n ?? 0) + 1 })
  }
  const emailsIn = new Map<string, CrmEmailInEntry>()   // gmailId -> reply
  const readIds = new Set<string>()
  const authorByAt = new Map<string, string>()
  // Setting a stage from this page writes a crm_stage row AND a legacy
  // lead_status row sharing one created_at, so Billing stays in sync. Collect
  // those timestamps first: the paired legacy row is then skipped everywhere,
  // both as current state (it maps back to a coarser stage) and in the
  // timeline (it's the same event, not a second one).
  const stageRowAt = new Set<string>()
  for (const row of logs) if (row.role === CRM_STAGE_ROLE) stageRowAt.add(row.created_at)

  for (const row of logs) {
    switch (row.role) {
      case LEAD_CAPTURE_ROLE: {
        const c = parseLeadCapture(row.message)
        if (c) {
          capture = { name: c.name ?? '', email: c.email ?? '', phone: c.phone ?? '' }
          capturedAt = c.at || row.created_at
          capturedManual = c.manual === true
        }
        break
      }
      case CONTACT_ROLE: {
        const c = parseContact(row.message)
        contact = { name: c.name, email: c.email, phone: c.phone }
        break
      }
      case TAGS_ROLE:
        tags = parseTags(row.message)
        break
      case ASSIGNMENT_ROLE:
        owner = (row.message ?? '').trim() || null
        break
      case REPLY_AUTHOR_ROLE: {
        const a = parseReplyAuthor(row.message)
        if (a?.email) authorByAt.set(row.created_at, a.email)
        break
      }
      case LEAD_STATUS_ROLE: {
        // Rows are ascending, so the newest stage-bearing row of either role
        // wins — a status set later from Billing correctly moves the stage.
        if (stageRowAt.has(row.created_at)) break
        const s = parseLeadStatus(row.message)
        const mapped = stageFromLeadStatus(s?.status)
        if (mapped) { stage = mapped; stageBy = s?.by ?? ''; stageAt = row.created_at }
        break
      }
      case CRM_STAGE_ROLE: {
        const s = parseCrmStage(row.message)
        if (s) { stage = s.stage; stageBy = s.changed_by; stageAt = row.created_at }
        break
      }
      case CRM_FIELD_ROLE: {
        const f = parseCrmField(row.message)
        if (f) overrides.set(f.field, f.value)
        break
      }
      case CRM_VALUE_ROLE: {
        const v = parseCrmValue(row.message)
        if (v) value = { estimated: v.estimated, won: v.won, currency: v.currency }
        break
      }
      case CRM_NOTE_ROLE: {
        const n = parseCrmNote(row.message)
        if (n) notesById.set(n.id, n) // ascending → newest revision of each note wins
        break
      }
      case CRM_TASK_ROLE: {
        const t = parseCrmTask(row.message)
        if (t) tasksById.set(t.id, t) // same rule: newest revision of each task wins
        break
      }
      case CRM_EMAIL_ROLE: {
        // An email we sent is a contact, so it counts as an outbound touch just
        // like an agent reply — it moves "last contacted" and feeds follow-ups.
        const e = parseCrmEmail(row.message)
        if (e) emailsSent.push(e)
        break
      }
      case CRM_EMAIL_IN_ROLE: {
        // Deduped on Gmail's message id, so a re-captured reply cannot appear
        // twice even if the sweep wrote it more than once.
        const e = parseCrmEmailIn(row.message)
        if (e) emailsIn.set(e.gmailId, e)
        break
      }
      case CRM_EMAIL_READ_ROLE: {
        const r = parseCrmEmailRead(row.message)
        if (r) readIds.add(r.gmailId)
        break
      }
    }
  }

  const calls = new Map<string, CallEntry>()
  const waMessages = new Map<string, { w: WaMessage; at: string }>()
  const lead = resolved.lead
  const kind: LeadKind = !lead ? 'chat' : leadSource(lead.message)

  // Effective contact: a manual override beats the agent-entered contact row,
  // which beats what was captured automatically, which beats the leads row.
  const pick = (field: 'name' | 'email' | 'phone') =>
    overrides.get(field) ?? (contact[field] || capture[field] || (lead?.[field] ?? '') || '')
  const effective = { name: pick('name'), email: pick('email'), phone: pick('phone') }
  // No name anywhere, but the customer has emailed us: their own mail client
  // says who they are ("Travis Cole"). Without this a sports record whose
  // address is masked showed "•••••• hidden" as the customer's name.
  if (!effective.name) {
    const named = [...emailsIn.values()]
      .filter((e) => e.fromName && !e.fromName.includes('@') && !/mailer-daemon|postmaster|no-?reply/i.test(e.from))
      .sort((a, b) => (b.at || '').localeCompare(a.at || ''))[0]
    if (named?.fromName) effective.name = named.fromName.replace(/^["']|["']$/g, '').trim()
  }

  // ── Messages ──────────────────────────────────────────────────────────────
  const messages = logs.filter((r) => r.role === 'user' || r.role === 'admin' || r.role === 'assistant' || r.role === 'visitor')
  const realMessages = messages.filter((m) => m.message !== '(session started)')
  const attachments: (AttachmentInfo & { at: string; by: string })[] = []
  const outboundAt: string[] = []
  let lastContactedAt: string | null = null

  for (const m of realMessages) {
    const att = parseAttachment(m.message)
    if (att) {
      attachments.push({
        ...att,
        at: asUtcIso(m.created_at) as string,
        by: m.role === 'admin' ? AGENT_LABEL(authorByAt.get(m.created_at) ?? '') : 'Visitor',
      })
    }
    if (m.role === 'admin') {
      outboundAt.push(asUtcIso(m.created_at) as string)
      lastContactedAt = asUtcIso(m.created_at)
    }
  }

  // An email we sent is an outbound touch too: it moves "last contacted" and
  // counts toward the follow-up tally, exactly like an agent reply in chat.
  for (const e of emailsSent) {
    const at = asUtcIso(e.at)
    if (!at) continue
    outboundAt.push(at)
    if (!lastContactedAt || at > lastContactedAt) lastContactedAt = at
  }

  // A WhatsApp message we sent is an outbound touch for the same reason an
  // email is — it is us reaching the customer.
  for (const row of logs) {
    if (row.role !== CRM_WA_OUT_ROLE) continue
    const at = asUtcIso(row.created_at)
    if (!at) continue
    outboundAt.push(at)
    if (!lastContactedAt || at > lastContactedAt) lastContactedAt = at
  }

  // A customer reply is deliberately NOT an outbound touch: `lastContactedAt`
  // measures OUR outreach and feeds the follow-up cadence, so folding an
  // inbound message into it would make a lead we have ignored look freshly
  // worked. The reply gets its own timestamp instead, and the unread count is
  // what says the ball is in our court.
  let lastReplyAt: string | null = null
  for (const e of emailsIn.values()) {
    const at = asUtcIso(e.at)
    if (at && (!lastReplyAt || at > lastReplyAt)) lastReplyAt = at
  }
  const unreadReplies = [...emailsIn.values()].filter((e) => !readIds.has(e.gmailId)).length

  const createdAt = asUtcIso(capturedAt ?? lead?.created_at ?? logs[0]?.created_at ?? null)
  const firstSeenAt = asUtcIso(visRes.data?.created_at ?? logs[0]?.created_at ?? lead?.created_at ?? null)
  const lastLog = logs[logs.length - 1]
  const lastActivityAt = asUtcIso(lastLog?.created_at ?? lead?.created_at ?? null)

  // ── Timeline ──────────────────────────────────────────────────────────────
  const timeline: TimelineEvent[] = []
  const push = (e: TimelineEvent) => timeline.push(e)
  // Previous revision of each task id, rebuilt as the loop walks forward.
  const seenTask = new Map<string, CrmTaskEntry>()
  // When the quote bot moved the stage — used to credit its assignments.
  const botStageTimes = logs.filter((r) => r.role === CRM_STAGE_ROLE && parseCrmStage(r.message)?.changed_by === 'zeeops-bot')
    .map((r) => Date.parse(asUtcIso(r.created_at) as string))

  push({
    id: 'created',
    at: createdAt ?? new Date().toISOString(),
    kind: 'created',
    group: 'system',
    actor: kind === 'chat' ? 'Visitor' : 'Inbox',
    title: kind === 'checkout' ? 'Checkout order received'
      // A dial-pad lead is a call too, but nobody rang in: the agent did.
      : kind === 'call' && isOutboundCallLeadMessage(lead?.message) ? 'Created for an outgoing call from the dial pad'
      : kind === 'call' ? 'Phone call received'
      : kind === 'whatsapp' ? 'WhatsApp message received'
      : kind === 'quote' ? 'Quote request received'
      : capturedManual ? 'Marked as a lead by an agent'
      : capturedAt ? 'Lead captured — visitor shared contact details'
      : 'Conversation started',
    body: effective.email || undefined,
  })

  for (const row of logs) {
    const at = asUtcIso(row.created_at) as string
    if (row.role === 'user' || row.role === 'visitor' || row.role === 'admin' || row.role === 'assistant') {
      if (row.message === '(session started)') continue
      const att = parseAttachment(row.message)
      const actor = row.role === 'admin'
        ? AGENT_LABEL(authorByAt.get(row.created_at) ?? '')
        : row.role === 'assistant' ? 'Bot' : 'Visitor'
      if (att) {
        push({ id: `att-${row.id ?? at}`, at, kind: 'attachment', group: 'messages', actor, title: `Shared a file — ${att.name}`, attachment: att })
      } else {
        push({ id: `msg-${row.id ?? at}`, at, kind: 'message', group: 'messages', actor, title: row.role === 'admin' ? 'Agent replied' : row.role === 'assistant' ? 'Bot replied' : 'Visitor message', body: row.message })
      }
      continue
    }
    if (row.role === CRM_STAGE_ROLE) {
      const s = parseCrmStage(row.message)
      if (s) push({ id: `stage-${row.id ?? at}`, at, kind: 'stage', group: 'stage', actor: AGENT_LABEL(s.changed_by), title: 'Stage changed', stage: s.stage, body: s.previous ?? undefined })
      continue
    }
    if (row.role === LEAD_STATUS_ROLE) {
      // A stage set from this page writes both rows with an identical
      // created_at (same trick reply_author uses), so the legacy row is the
      // same event — only surface it when it came from somewhere else, i.e.
      // the Billing tab's status dropdown.
      if (stageRowAt.has(row.created_at)) continue
      const s = parseLeadStatus(row.message)
      const mapped = stageFromLeadStatus(s?.status)
      if (mapped) push({ id: `status-${row.id ?? at}`, at, kind: 'stage', group: 'stage', actor: AGENT_LABEL(s?.by ?? ''), title: 'Status set from Billing', stage: mapped })
      continue
    }
    if (row.role === ASSIGNMENT_ROLE) {
      const email = (row.message ?? '').trim()
      // An assignment row does not say who made it, so it used to read as the
      // assignee assigning themselves. The quote bot assigns in the same second
      // it moves the stage (lib/quotebot.ts), which is how it is told apart.
      const t = Date.parse(at)
      const byBot = botStageTimes.some((b) => Math.abs(b - t) < 5000)
      push({ id: `assign-${row.id ?? at}`, at, kind: 'assign', group: 'system', actor: byBot ? AGENT_LABEL('zeeops-bot') : email ? AGENT_LABEL(email) : 'System', title: email ? `Assigned to ${AGENT_LABEL(email)}` : 'Released — back to the unassigned pool' })
      continue
    }
    if (row.role === CRM_FIELD_ROLE) {
      const f = parseCrmField(row.message)
      if (f) push({ id: `field-${row.id ?? at}`, at, kind: 'field', group: 'system', actor: AGENT_LABEL(f.updated_by), title: `${f.field[0].toUpperCase()}${f.field.slice(1)} updated`, body: f.value || '(cleared)' })
      continue
    }
    if (row.role === CRM_VALUE_ROLE) {
      const v = parseCrmValue(row.message)
      if (v) push({ id: `value-${row.id ?? at}`, at, kind: 'value', group: 'system', actor: AGENT_LABEL(v.updated_by), title: 'Deal value updated', body: JSON.stringify({ estimated: v.estimated, won: v.won, currency: v.currency }) })
      continue
    }
    if (row.role === CRM_NOTE_ROLE) {
      const n = parseCrmNote(row.message)
      if (!n) continue
      push({
        id: `note-${row.id ?? at}`, at, kind: 'note', group: 'notes', actor: AGENT_LABEL(n.author),
        title: n.deleted ? 'Note deleted' : n.edited_at ? 'Note edited' : 'Note added',
        body: n.deleted ? undefined : n.body, noteId: n.id, editedAt: n.edited_at,
      })
      continue
    }
    if (row.role === CRM_EMAIL_ROLE) {
      const e = parseCrmEmail(row.message)
      if (e) {
        const op = opens.get(e.id)
        if (op) { e.openedAt = asUtcIso(op.at) ?? op.at; e.opens = op.n }
        // Imported sends carry the whole quoted chain inside `body` (the
        // composer's own sends never do). Split it off the way inbound mail is,
        // so the record shows the agent's words and folds the history away.
        if (!e.html && !e.quoted) {
          const split = splitQuoted(e.body)
          if (split.quoted && split.visible.trim()) { e.body = split.visible; e.quoted = split.quoted }
          else {
            const g = cutAtGutter(e.body)
            if (g && g.visible) { e.body = g.visible; e.quoted = g.quoted }
          }
        }
        push({
          // An agent's Gmail-side send is recorded when the sweep finds it, so
          // its row is later than the mail; place it by when it was sent.
          id: `email-${row.id ?? at}`, at: e.imported ? (asUtcIso(e.at) ?? at) : at, kind: 'email', group: 'messages',
          actor: AGENT_LABEL(e.sentBy), title: `Emailed ${e.to}`,
          body: e.subject, email: e,
        })
      }
      continue
    }
    if (row.role === CRM_EMAIL_IN_ROLE) {
      // Emitted after the loop from the deduped map — see below. Skipping here
      // keeps one event per reply even if the sweep wrote the row twice.
      continue
    }
    if (row.role === CRM_CALL_ROLE) {
      // Several rows share a SID — one when it was dialled, one when it ended,
      // and one more when its RECORDING finished — so they are folded after the
      // loop into a single event rather than showing the same call three times.
      //
      // FIELD BY FIELD, not newest-row-wins. The recording row knows the audio
      // and nothing else: it carries no status, no duration and no agent,
      // because Twilio's recording callback does not send them. Replacing the
      // whole entry with it turned a finished four-minute call into a blank one
      // the moment its recording landed. A blank field now keeps what the
      // earlier row said; only a filled one overwrites.
      const c = parseCall(row.message)
      if (!c) continue
      calls.set(c.sid, foldCall(calls.get(c.sid), c))
      continue
    }
    if (row.role === CRM_WA_OUT_ROLE || row.role === CRM_WA_IN_ROLE) {
      // An outbound message can have SEVERAL rows: one when it was accepted,
      // then one per delivery update. They are folded by SID after the loop —
      // newest wins — so the timeline shows one message whose title reflects
      // what finally happened, rather than the same line three times.
      const w = parseWaMessage(row.message)
      if (w) {
        const key = w.sid || `row-${row.id ?? at}`
        // Newest row wins for the CONTENT (it carries the delivery outcome) but
        // the timestamp stays the earliest — that is when the agent actually
        // sent it. Taking the newest row's time moved a message minutes down
        // the timeline the moment WhatsApp reported back, so a reply appeared
        // to arrive before the message it answered.
        const first = waMessages.get(key)?.at
        waMessages.set(key, { w, at: first && first < at ? first : at })
      }
      continue
    }
    if (row.role === CRM_TASK_ROLE) {
      const t = parseCrmTask(row.message)
      if (!t) continue
      // Each row is one revision, so what CHANGED is only knowable by diffing
      // against the revision before it. seenTask holds the previous state of
      // every task id as we walk forward in time.
      const prev = seenTask.get(t.id)
      seenTask.set(t.id, t)
      const actor = AGENT_LABEL(t.updated_by || t.completed_by || t.created_by)
      let title: string
      if (!prev) title = 'Task created'
      else if (t.deleted && !prev.deleted) title = 'Task deleted'
      else if (t.status === 'done' && prev.status !== 'done') title = 'Task completed'
      else if (t.status === 'open' && prev.status === 'done') title = 'Task reopened'
      else if (t.assignee !== prev.assignee) {
        title = t.assignee ? `Task reassigned to ${AGENT_LABEL(t.assignee)}` : 'Task unassigned'
      } else if (t.due_at !== prev.due_at) title = 'Task rescheduled'
      else title = 'Task updated'

      push({
        id: `task-${row.id ?? at}`, at, kind: 'task', group: 'tasks', actor, title,
        body: t.title, taskType: t.type, taskDone: t.status === 'done',
      })
      continue
    }
  }

  // Inbound replies, one event per Gmail message id.
  //
  // Emitted from the deduped map rather than inline in the row loop above: the
  // loop parses each row afresh, so the previous identity check
  // (`emailsIn.get(id) === parsed`) compared two different objects and was
  // never true — the header counted three replies while the timeline showed
  // none. Iterating the map cannot drift from the count for the same reason it
  // produces it.
  for (const e of emailsIn.values()) {
    const at = asUtcIso(e.at)
    if (!at) continue
    if (/^\s*>/m.test(e.body)) {
      const g = cutAtGutter(e.body)
      if (g) {
        e.quoted = e.quoted ? `${g.quoted}\n${e.quoted}` : g.quoted
        e.body = g.visible
        if (!g.visible) e.textless = true   // nothing but quoted history — "see the attachment"
      }
    }
    push({
      id: `email-in-${e.gmailId}`, at, kind: 'email_in', group: 'messages',
      actor: e.fromName || e.from, title: 'Replied by email',
      body: e.subject, inbound: e, unread: !readIds.has(e.gmailId),
    })
  }

  // ── email attachments ─────────────────────────────────────────────────────
  // Stored as bucket PATHS, never URLs, so a link cannot outlive the session it
  // was shown in. Every path on the record is signed in one batched call here,
  // and the resulting hour-long URLs are what the timeline and the Attachments
  // panel render. They also join the panel that already lists chat files, so an
  // agent has one place to look for "what has been exchanged".
  const emailFiles: { att: EmailAttachment; at: string; by: string }[] = []
  for (const e of emailsSent) {
    for (const a of e.attachments ?? []) emailFiles.push({ att: a, at: asUtcIso(e.at) ?? '', by: AGENT_LABEL(e.sentBy) })
  }
  for (const e of emailsIn.values()) {
    for (const a of e.attachments ?? []) emailFiles.push({ att: a, at: asUtcIso(e.at) ?? '', by: e.fromName || e.from })
  }
  const signed = await signAttachments(emailFiles.map((f) => f.att))
  const signedByPath = new Map(signed.map((s) => [s.path, s.url]))
  emailFiles.forEach((f, i) => {
    const url = signed[i]?.url
    if (!url) return
    attachments.push({ url, name: f.att.name, mime: f.att.mime, size: f.att.size, at: f.at, by: f.by })
  })
  // Hand the signed URLs to the timeline entries too, so a file can be opened
  // straight from the message it arrived with.
  for (const ev of timeline) {
    const list = ev.kind === 'email' ? ev.email?.attachments : ev.kind === 'email_in' ? ev.inbound?.attachments : null
    if (!list?.length) continue
    ev.files = list.map((a) => ({ name: a.name, mime: a.mime, size: a.size, url: signedByPath.get(a.path) ?? null }))
  }

  // One event per WhatsApp message, from the folded map. `at` is the FIRST
  // row's timestamp — when it was sent — not the delivery report's, or a
  // message would jump down the timeline minutes after it was written.
  for (const { w, at } of waMessages.values()) {
    const outbound = w.direction === 'outbound'
    const label = waDeliveryLabel(w)
    push({
      id: `wa-${w.sid || at}`, at, kind: outbound ? 'wa_out' : 'wa_in', group: 'messages',
      actor: outbound ? (w.bot ? 'WhatsApp assistant' : AGENT_LABEL(w.sentBy ?? '')) : 'Customer',
      // The number is NOT in the title: a masked record would otherwise leak it
      // in the one line that is always visible.
      title: label.title,
      body: label.failed ? [w.body, waErrorHint(w.errorCode)].filter(Boolean).join('\n\n') : w.body,
      wa: w,
    })
  }

  // One event per call, from the folded map. A call that is still ringing says
  // so; a finished one carries how long it lasted, which is the number anybody
  // reading the record actually wants.
  for (const c of calls.values()) {
    const at = asUtcIso(c.at)
    if (!at) continue
    const answered = (c.duration ?? 0) > 0
    push({ id: `call-${c.sid}`, at, ...callEventShape(c) })
    // A call we placed is an outbound touch, like an email or a WhatsApp
    // message — it is us reaching the customer.
    // A voicemail is the customer reaching US, so it is deliberately not an
    // outbound touch — the same rule an inbound email follows.
    // A call logged by hand ("Log a call") is our outreach whatever happened
    // on it — the agent rang the customer from their own phone.
    if ((answered || c.manual) && c.status !== 'voicemail' && !c.status.startsWith('inbound') && c.direction !== 'inbound') {
      outboundAt.push(at)
      if (!lastContactedAt || at > lastContactedAt) lastContactedAt = at
    }
  }

  timeline.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())

  // ── Related leads (same person, any site the member can see) ───────────────
  const related = await findRelatedLeads(member, { id, email: effective.email, phone: effective.phone })

  // ── Calls that live on a RELATED lead ──────────────────────────────────────
  // A chat lead often has no phone number, so when the same person CALLS, the
  // call files by caller-id onto their quote/call lead instead — and this
  // record showed no trace of it (found via a real case, 2026-09-04: "call hui
  // to kahan hai call?"). The same person's calls are surfaced here read-only:
  // they carry callLeadId so the audio streams from the record that actually
  // owns the sid, and they never count as THIS lead's outreach or move its
  // lastContactedAt — the owning record keeps that.
  if (related.length > 0) {
    const { data: sibRows } = await supabase.from('chat_logs')
      .select('session_id, message, created_at')
      .in('session_id', related.map((r) => r.id)).eq('role', CRM_CALL_ROLE)
      .order('created_at', { ascending: true }).limit(200)
    const sibCalls = new Map<string, { c: CallEntry; leadId: string }>()
    for (const r of sibRows ?? []) {
      const c = parseCall(r.message)
      if (!c) continue
      sibCalls.set(c.sid, { c: foldCall(sibCalls.get(c.sid)?.c, c), leadId: r.session_id })
    }
    const labelOf = new Map(related.map((r) => [r.id, (r.name ?? '').trim() || r.siteName]))
    for (const { c, leadId: sourceId } of sibCalls.values()) {
      if (calls.has(c.sid)) continue
      const at = asUtcIso(c.at)
      if (!at) continue
      const shape = callEventShape(c)
      timeline.push({
        id: `call-${c.sid}`, at, ...shape,
        title: `${shape.title} · on related lead ${labelOf.get(sourceId) ?? ''}`.trim(),
        callLeadId: sourceId,
      })
    }
    timeline.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
  }

  // ── Assignable owners ─────────────────────────────────────────────────────
  // Who can be given this lead: the AGENTS who work this site.
  //
  // Two rules that were both wrong before. An empty `assigned_sites` means
  // EVERY site in the workspace, not none (lib/auth.ts's memberSites) — and
  // every member here has an empty list, so testing `.includes(siteId)`
  // excluded all of them and the dropdown offered only admins. And admins were
  // included on purpose, which is backwards: they run the system, they are not
  // on the rota, and listing them made the list twice as long as the team.
  const wsSites = new Set(workspaceSites(member.workspace))
  const assignable = new Set<string>()
  for (const m of membersRes.data ?? []) {
    if (m.role === 'admin') continue
    const sites = m.assigned_sites ?? []
    if (sites.length === 0 || sites.includes(siteId)) assignable.add(m.email)
  }
  // A form or phone lead can be moved to the site it really belongs to — a call
  // on the shared number is filed on a placeholder site (lib/inbound.ts). A chat
  // came from one widget, so its site is a fact and is not offered.
  let siteChoices: { id: string; name: string }[] = []
  if (isQuoteSessionId(id)) {
    const { data: rows } = await supabase.from('sites').select('site_id, name').in('site_id', memberSites(member))
    siteChoices = (rows ?? []).map((r) => ({ id: String(r.site_id), name: String(r.name ?? r.site_id) }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }
  // The current owner stays listed even if they no longer qualify, or the
  // dropdown would silently show somebody else's lead as unassigned.
  if (owner) assignable.add(owner)
  void wsSites

  const notes = Array.from(notesById.values())
    .filter((n) => !n.deleted)
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())

  const liveTasks = Array.from(tasksById.values()).filter((t) => !t.deleted)
  const openTasks = liveTasks.filter((t) => t.status === 'open').sort(byDueAsc)
  const doneTasks = liveTasks.filter((t) => t.status === 'done').sort(byCompletedDesc)

  // Reads the rows already in hand plus one cached lookup — no extra query per
  // WhatsApp row, and the lookup is per NUMBER so it is shared across leads.
  const rawPhone = (capture.phone || contact.phone || lead?.phone || '').trim()
  const whatsapp = whatsAppStateFrom(
    logs.filter((r) => r.role === CRM_WA_IN_ROLE || r.role === CRM_WA_OUT_ROLE)
      .map((r) => ({ role: r.role, message: r.message ?? '' })),
    rawPhone ? await cachedLineType(phoneKey(rawPhone) ?? '') : null,
    !!rawPhone,
  )

  // Rows are oldest-first, so the last WhatsApp row seen is the latest message.
  let lastWaInbound = false
  for (const r of logs) {
    if (r.role === CRM_WA_IN_ROLE) lastWaInbound = true
    else if (r.role === CRM_WA_OUT_ROLE && !isBotWaRow(r.message)) lastWaInbound = false
  }

  // Newest row wins, so un-marking is another row rather than a delete.
  let notALead: NotALeadMark | undefined
  for (const r of logs) {
    if (r.role !== CRM_NOT_A_LEAD_ROLE) continue
    const m = parseNotALead(r.message)
    if (m) notALead = m.spam ? m : undefined
  }

  let botDraft = foldDrafts(logs).filter((d) => d.status === 'pending').pop() ?? null
  // The card says who the email will leave from. A draft remembers the agent
  // the bot picked when it wrote it; once the lead is handed to someone else,
  // sending goes out from the NEW owner's mailbox (lib/leadsender.ts), so the
  // card must say so too. Shazzy, 3 Dec 2026: lead moved Steve → Mark, card
  // still read "from stevehayes@…" although Mark's send left from Mark.
  if (botDraft && owner && owner.toLowerCase() !== botDraft.agent.toLowerCase()) {
    const cfg = googleConfig(PUBLIC_BASE)
    if (cfg) {
      const s = await currentSender(id, siteId, botDraft.agent, botDraft.from, cfg).catch(() => null)
      if (s?.moved) botDraft = { ...botDraft, agent: s.agent, from: s.from }
    }
  }

  const record: LeadRecord = {
    recipientLocked: member.role !== 'admin',
    whatsapp,
    waAwaitingReply: lastWaInbound,
    notALead,
    botDraft,
    id,
    siteId,
    siteName,
    kind,
    sourceLabel: kind === 'reorder' ? 'Reorder (existing customer)' : kind === 'checkout' ? 'Checkout order (email)' : kind === 'call' ? 'Phone call' : kind === 'whatsapp' ? 'WhatsApp message' : kind === 'quote' ? 'Custom quote (email)' : 'Chat widget',
    hasConversation: realMessages.length > 0,
    contact: effective,
    captured: {
      name: capture.name || contact.name || lead?.name || '',
      email: capture.email || contact.email || lead?.email || '',
      phone: capture.phone || contact.phone || lead?.phone || '',
    },
    overriddenFields: Array.from(overrides.keys()),
    owner: owner ?? defaultOwnerForSite(siteId),
    stage: stage ?? 'new',
    stageBy,
    stageAt: asUtcIso(stageAt),
    value,
    followUps: deriveFollowUps(outboundAt),
    createdAt,
    firstSeenAt,
    lastActivityAt,
    lastContactedAt,
    missedCall: (() => {
      if (!missedCallsApply(siteWorkspace(siteId))) return null
      const m = openMissedCall([...calls.values()], Date.now() - MISSED_WINDOW_DAYS * 86_400_000)
      const at = m ? asUtcIso(m.at) : null
      return m && at ? { at, kind: m.status === 'voicemail' ? 'voicemail' as const : 'missed' as const } : null
    })(),
    lastReplyAt,
    unreadReplies,
    country: visRes.data?.country ?? null,
    referrer: referrerOf(visRes.data?.page_url ?? null),
    tags,
    quoteMessage: lead?.message ? stripQuoteTag(lead.message) : null,
    notes,
    openTasks,
    doneTasks,
    attachments: attachments.reverse(),
    related,
    timeline,
    assignableMembers: Array.from(assignable).sort(),
    siteChoices,
    messageCount: realMessages.length,
  }

  // The payment links come out of rows this function already has, so hiding
  // them costs no extra query. See redactLinks: the customer quotes the link
  // back at us, so not storing our own copy was never going to be enough.
  return canSeeContacts(member) ? record : hideContacts(record, payLinksInRows(logs))
}

/**
 * The record as an agent who may not see contacts gets it.
 *
 * Every field that can carry an address or a number, not just the two obvious
 * ones. The list was built by reading the payload rather than by guessing, and
 * these are the ones that actually carry it:
 *   • contact / captured — the columns themselves, and the NAME, which falls
 *     back to the email whenever a lead arrived without one
 *   • quoteMessage — the entire original form email, "Email: … Phone: …" and all
 *   • notes — free text somebody may well have pasted an address into
 *   • timeline messages — a chat transcript is whatever the visitor typed
 *   • sent email — `to`, `cc`, subject and body (the body carries the quoted
 *     chain); `from` is OUR OWN alias and stays, since the agent picks it
 *   • inbound replies — `from` is the customer, and the body is theirs
 *   • related leads — the same person's other leads, matched on the contact
 *
 * The stored data is untouched. This is a read edge: an admin still sees all of
 * it, and nothing here is destructive.
 */
function hideContacts(rec: LeadRecord, payLinks: string[] = []): LeadRecord {
  // One scrub, used everywhere below, so a field cannot pick up the address
  // rule and miss the link rule. A payment link is PII on this record for the
  // same reason an address is: opening it shows the customer on PayPal's own
  // page.
  const scrub = <T extends string | null | undefined>(t: T) => redactLinks(scrubText(t), payLinks)
  const softName = (n: string) => (/@/.test(n) || /\d{7,}/.test(n) ? (scrubText(n) ?? '') : n)
  // FILES ARE NO LONGER HIDDEN — the owner's explicit decision, 2026-09-03,
  // made knowing what it trades away: a scanned order form or a screenshot can
  // carry the customer's address and number as pixels, which no text scrub
  // reaches. In this business an attachment is nearly always the artwork the
  // agent needs, and hiding every file routed all of them through an admin.
  // Filenames still go through softName, since "quote_john_+15125550142.pdf"
  // is a phone number in text form and THAT rule has not changed.
  const openFile = (f: { name: string; mime: string; size: number; url: string | null }) =>
    ({ ...f, name: softName(f.name) || 'Attachment' })

  return {
    ...rec,
    contactsHidden: true,
    attachments: rec.attachments.map((a) => ({ ...a, name: softName(a.name) || 'Attachment' })),
    contact: { name: softName(rec.contact.name), email: rec.contact.email ? HIDDEN_EMAIL : '', phone: rec.contact.phone ? HIDDEN_PHONE : '' },
    captured: { name: softName(rec.captured.name), email: rec.captured.email ? HIDDEN_EMAIL : '', phone: rec.captured.phone ? HIDDEN_PHONE : '' },
    quoteMessage: scrub(rec.quoteMessage),
    notes: rec.notes.map((n) => ({ ...n, body: scrub(n.body) ?? '' })),
    // Task titles are free text, and the quote bot writes the customer's
    // address into one ("Send the price quote — someone@… gave size, style and
    // quantity"). /api/tasks already scrubbed them; the record did not — caught
    // by the packaging probe on 2026-11-10.
    openTasks: rec.openTasks.map((t) => ({ ...t, title: scrub(t.title) ?? '' })),
    doneTasks: rec.doneTasks.map((t) => ({ ...t, title: scrub(t.title) ?? '' })),
    // The quote bot's pending email carries the recipient and the customer's
    // own Cc list. The send (/api/leads/[id]/bot-draft) uses the stored draft's
    // addresses, never these, so masking them costs the agent nothing.
    botDraft: rec.botDraft && {
      ...rec.botDraft,
      to: HIDDEN_EMAIL,
      cc: rec.botDraft.cc ? HIDDEN_EMAIL : rec.botDraft.cc,
      subject: scrub(rec.botDraft.subject) ?? '',
      text: scrub(rec.botDraft.text) ?? '',
      why: rec.botDraft.why === undefined ? undefined : (scrub(rec.botDraft.why) ?? ''),
    },
    related: rec.related.map((r) => ({
      ...r, name: r.name ? softName(r.name) : r.name, email: maskEmail(r.email), phone: maskPhone(r.phone),
    })),
    timeline: rec.timeline.map((e) => ({
      ...e,
      // An inbound reply's actor is `fromName || from`, so a customer who
      // sends mail with no display name put their whole address on the
      // timeline as the event's byline — the one field on this record that was
      // never scrubbed. scrubText masks addresses and leaves agent labels and
      // human names alone, which is exactly what a byline needs.
      actor: scrub(e.actor) ?? '',
      title: scrub(e.title) ?? '',
      body: e.body === undefined ? undefined : (scrub(e.body) ?? ''),
      // A logged call's note is free text an agent typed; the dialled number
      // on a missed call is OUR line, but masked anyway (fails closed).
      call: e.call && { ...e.call, ...(e.call.note ? { note: scrub(e.call.note) ?? '' } : {}), ...(e.call.to ? { to: '' } : {}) },
      email: e.email && {
        ...e.email,
        to: HIDDEN_EMAIL,
        cc: e.email.cc ? HIDDEN_EMAIL : e.email.cc,
        ...('bcc' in e.email && e.email.bcc ? { bcc: HIDDEN_EMAIL } : {}),
        subject: scrub(e.email.subject) ?? '',
        body: scrub(e.email.body) ?? '',
        // The quoted chain, same as on the inbound branch below — and this is
        // where it actually leaked. A reply we send quotes the customer's own
        // message, headers and all, so `quoted` on an OUTBOUND email carries
        // "From: Name <address>" verbatim. The inbound branch had this from the
        // start; the outbound one did not, and three copies of a live
        // customer's address were being served to an agent whose `contact.email`
        // field said "hidden".
        quoted: scrub(e.email.quoted) ?? undefined,
        snippet: scrub(e.email.snippet) ?? '',
      },
      files: e.files?.map(openFile),
      wa: e.wa && { ...e.wa, from: HIDDEN_PHONE, to: HIDDEN_PHONE, body: scrub(e.wa.body) ?? '' },
      inbound: e.inbound && {
        ...e.inbound,
        from: HIDDEN_EMAIL,
        to: HIDDEN_EMAIL,
        subject: scrub(e.inbound.subject) ?? '',
        body: scrub(e.inbound.body) ?? '',
        // The quoted chain and the signature the reply was trimmed of — which
        // is exactly where a customer's own phone number and address live.
        quoted: scrub(e.inbound.quoted),
        snippet: scrub(e.inbound.snippet) ?? '',
        attachments: e.inbound.attachments?.map((a) => ({ ...a, name: softName(a.name) || 'Attachment' })),
        skippedAttachments: e.inbound.skippedAttachments?.map((a) => ({ ...a, name: softName(a.name) || 'Attachment' })),
      },
    })),
  }
}

// active_visitors packs the original referrer into its page_url JSON blob (see
// lib/visitor.ts). Only the referrer is needed here, so it's read directly
// rather than pulling in the full unpack.
function referrerOf(packed: string | null): string | null {
  if (!packed) return null
  try {
    const o = JSON.parse(packed)
    return typeof o?.r === 'string' && o.r ? o.r : null
  } catch {
    return null
  }
}

// The same-party rule lives in lib/identity.ts so search groups results by
// exactly the rule Related Leads matches on.

// Other leads from the same person — matched on email or phone, across every
// site the member is allowed to see (never beyond: a shared email must not
// reveal that a site they have no access to exists).
function foldCall(prev: CallEntry | undefined, c: CallEntry): CallEntry {
  return !prev ? c : {
    ...prev,
    ...(c.by ? { by: c.by } : {}),
    ...(c.at ? { at: c.at } : {}),
    ...(c.status ? { status: c.status } : {}),
    ...(c.duration !== undefined ? { duration: c.duration } : {}),
    ...(c.recordingSid ? { recordingSid: c.recordingSid } : {}),
  }
}

// How one call renders as a timeline event — shared between this lead's own
// calls and the ones surfaced from RELATED leads, so the two can never word
// the same call differently.
function callEventShape(c: CallEntry): Pick<TimelineEvent, 'kind' | 'group' | 'actor' | 'title' | 'call'> {
  const len = callDurationLabel(c.duration)
  const answered = (c.duration ?? 0) > 0
  if (c.manual) {
    // Logged by hand on the lead ("Log a call"): the agent's own phone.
    const what = isManualCallOutcome(c.status) ? MANUAL_CALL_OUTCOMES[c.status] : 'Call'
    return {
      kind: 'call', group: 'messages', actor: AGENT_LABEL(c.by),
      title: `${c.direction === 'inbound' ? 'Call from the customer' : 'Called'} — ${what.toLowerCase()}${len ? `, ${len}` : ''} (logged)${c.note ? `: ${c.note}` : ''}`,
      call: c,
    }
  }
  return {
    kind: 'call', group: 'messages',
    // 'voicemail' and 'inbound' are the customer reaching US; everything
    // else is a call an agent placed.
    actor: c.status === 'voicemail' || c.status.startsWith('inbound') ? 'Customer' : AGENT_LABEL(c.by),
    title: c.status === 'voicemail' ? `Voicemail${len ? ` — ${len}` : ''}`
      : c.status === MISSED_CALL_STATUS ? 'Missed call — nobody answered, no message left. Call back.'
      : c.status === 'inbound_whatsapp' ? `WhatsApp call${len ? ` — ${len}` : ''}`
      : c.status === 'inbound' ? `Incoming call${len ? ` — ${len}` : ''}`
      : c.status === 'ringing' ? 'Calling…'
      : answered ? `Called — ${len}`
      : `Call not answered (${c.status})`,
    call: c,
  }
}

// The ">"-gutter boundary. splitQuoted is deliberately cautious (it abandons an
// inferred boundary when prose sits below it), which is right for a reply
// pasted inline — but a wall of ">>>>>>>>>>>>" lines is never the new
// message. Cut at the first gutter line, taking the "On … wrote:" line just
// above it along; only when real words precede it. Bodies arrive with CRLF.
function cutAtGutter(body: string): { visible: string; quoted: string } | null {
  const lines = body.replace(/\r\n?/g, '\n').split('\n')
  let cut = lines.findIndex((l) => /^\s*>/.test(l))
  if (cut < 0) return null
  if (cut === 0) {
    // Bottom-posted: the gutter wall comes FIRST and the new words sit under
    // it. The wall folds; whatever follows it is the message.
    let end = 0
    while (end < lines.length && (/^\s*>/.test(lines[end]) || !lines[end].trim())) end++
    const tail = lines.slice(end).join('\n').trim()
    const head = lines.slice(0, end).join('\n').trim()
    if (!tail || !head) return null
    // The words under the wall may themselves be followed by more quoting
    // (an interleaved reply): fold that too, keeping only the prose visible.
    const again = cutAtGutter(tail)
    return again ? { visible: again.visible, quoted: `${head}\n\n${again.quoted}` } : { visible: tail, quoted: head }
  }
  let k = cut - 1
  while (k >= 0 && !lines[k].trim()) k--
  if (k >= 0 && /wrote:\s*$/.test(lines[k])) { cut = k; if (k > 0 && /^On\b/.test(lines[k - 1]) && !/wrote:/.test(lines[k - 1])) cut = k - 1 }
  const visible = lines.slice(0, cut).join('\n').trim()
  const quoted = lines.slice(cut).join('\n').trim()
  // visible may be EMPTY: an "On … wrote:" line straight into the wall is a
  // reply with no words of its own (an attachment on its own, usually).
  return quoted ? { visible, quoted } : null
}

export async function findRelatedLeads(
  member: Member,
  self: { id: string; email: string; phone: string },
): Promise<RelatedLead[]> {
  const email = self.email.trim().toLowerCase()
  const phone = digitsOnly(self.phone)
  if (!email && phone.length < 7) return []

  const allowed = memberSites(member)
  if (allowed.length === 0) return []

  const [leadsRes, captureRes, sitesRes] = await Promise.all([
    email
      ? supabase.from('leads').select('id, site_id, name, email, phone, message, created_at')
          .ilike('email', email).in('site_id', allowed).limit(200)
      : Promise.resolve({ data: [] as LeadRow[] }),
    // lead_capture rows keep the email inside their JSON, so this is a LIKE
    // scan — bounded by site scope and a hard limit, and only ever run on a
    // record page load (never on a poll).
    email
      ? supabase.from('chat_logs').select('session_id, site_id, message, created_at')
          .eq('role', LEAD_CAPTURE_ROLE).in('site_id', allowed)
          .ilike('message', `%${email}%`).limit(200)
      : Promise.resolve({ data: [] as { session_id: string; site_id: string; message: string; created_at: string }[] }),
    supabase.from('sites').select('site_id, name'),
  ])

  const siteName: Record<string, string> = {}
  for (const s of sitesRes.data ?? []) siteName[s.site_id] = s.name

  const out = new Map<string, RelatedLead>()

  for (const r of (captureRes.data ?? []) as { session_id: string; site_id: string; message: string; created_at: string }[]) {
    if (r.session_id === self.id) continue
    const c = parseLeadCapture(r.message)
    const rowEmail = (c?.email ?? '').toLowerCase()
    const matchedOn = rowEmail && rowEmail === email ? 'email' : samePhone(c?.phone, self.phone) ? 'phone' : null
    if (!matchedOn) continue
    out.set(r.session_id, {
      id: r.session_id, siteId: r.site_id, siteName: siteName[r.site_id] ?? r.site_id,
      name: c?.name ?? null, email: c?.email ?? null, phone: c?.phone ?? null,
      at: asUtcIso(c?.at || r.created_at) as string, kind: 'chat', matchedOn,
    })
  }

  for (const l of (leadsRes.data ?? []) as LeadRow[]) {
    const recordId = quoteSessionId(l.id)
    if (recordId === self.id) continue
    const rowEmail = (l.email ?? '').toLowerCase()
    const matchedOn = rowEmail && rowEmail === email ? 'email' : samePhone(l.phone, self.phone) ? 'phone' : null
    if (!matchedOn) continue
    // A chat lead already surfaced above via its lead_capture row is the same
    // person on the same site — don't list it twice under two ids.
    const dupe = Array.from(out.values()).some(
      (r) => r.siteId === l.site_id && (r.email ?? '').toLowerCase() === rowEmail && r.kind === 'chat' &&
        !isCheckoutLeadMessage(l.message) && !isQuoteLeadMessage(l.message))
    if (dupe) continue
    out.set(recordId, {
      id: recordId, siteId: l.site_id, siteName: siteName[l.site_id] ?? l.site_id,
      name: l.name, email: l.email, phone: l.phone,
      at: asUtcIso(l.created_at) as string,
      kind: leadSource(l.message),
      matchedOn,
    })
  }

  // Own-leads-only (lib/ownleads.ts): the same customer's OTHER leads are shown
  // only when they are his too — a colleague's record is not his to see.
  const mine = isOwnLeadsOnly(member) ? await ownedSessions(member) : null
  return Array.from(out.values())
    .filter((r) => !mine || mine.has(r.id))
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).slice(0, 25)
}
