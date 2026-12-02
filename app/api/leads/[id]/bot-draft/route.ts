import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { canSeeContacts } from '@/lib/pii'
import { guardLeadAccess, writeControlRow, markThreadRepliesRead } from '@/lib/leadrecord'
import { googleConfig, sendEmail, GmailAuthError } from '@/lib/gmail'
import { currentSender } from '@/lib/leadsender'
import { threadContextFor } from '@/lib/emailsweep'
import { buildSendSignature } from '@/lib/sendsignature'
import { openPixelHtml } from '@/lib/emailtrack'
import { makeSnippet, newEmailId, type CrmEmailEntry } from '@/lib/crmemail'
import { emailHtml, BOT_ACTOR } from '@/lib/quotebotcore'
import { CRM_BOT_ROLE, botTeamFor } from '@/lib/quotebot'
import { CRM_EMAIL_ROLE, CRM_TASK_ROLE, CRM_NOTE_ROLE, type CrmNoteEntry } from '@/lib/crm'
import { applyStageChange } from '@/lib/stagechange'
import { newTaskId, type CrmTaskEntry } from '@/lib/tasks'
import { sendPushToMember } from '@/lib/push'
import { supabase } from '@/lib/supabase'
import { CRM_BOT_DRAFT_ROLE, foldDrafts, type BotDraft } from '@/lib/botdraft'

const DRAFT_CLAIM_ROLE = 'crm_bot_draft_claim'
import { sanitizeHtml } from '@/lib/richtext'
import { draftHtmlToText, hasFormatting } from '@/lib/draftrich'
import {
  EMAIL_ATTACHMENT_BUCKET, MAX_EMAIL_ATTACHMENTS, MAX_EMAIL_ATTACHMENTS_TOTAL,
  parseEmailAttachments, humanSize,
} from '@/lib/emailattach'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const PUBLIC_BASE = (process.env.NEXT_PUBLIC_BASE_URL || 'https://chat.zeeops.dev').replace(/\/$/, '')

// The agent's decision on a bot draft (lib/botdraft.ts): send it — exactly
// as the bot would have, from the lead's agent's mailbox, threaded, signed,
// tracked — or discard it. Either way the bot's ledger gets the row that
// keeps or stops its follow-ups.
//
// Since 1 Dec 2026 the agent may FORMAT the draft and ATTACH files first
// (owner: "draft mein formatting aur attachment ka option"). The card posts
// `html` only once the agent has touched the message, so an untouched draft
// still leaves exactly as before (emailHtml of the stored text). Posted HTML
// is never trusted: it goes through the composer's own sanitiser
// (lib/richtext.ts) and the text half is derived from what survived. Files
// are named by storage path only and read back here, like the composer's.
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const member = await getMember(req)
  const access = await guardLeadAccess(member, id, 'email')
  if (!access.ok) return NextResponse.json({ error: 'Not allowed' }, { status: access.status })
  const body = await req.json().catch(() => ({}))
  const action = body.action === 'discard' ? 'discard' : 'send'
  const draftId = String(body.draftId ?? '')

  const { data } = await supabase.from('chat_logs').select('role, message, site_id')
    .eq('session_id', id).eq('role', CRM_BOT_DRAFT_ROLE).order('created_at', { ascending: true })
  const rows = (data ?? []) as { role: string; message: string; site_id: string }[]
  const draft = foldDrafts(rows).find((d) => d.id === draftId)
  if (!draft) return NextResponse.json({ error: 'That draft is not on this lead.' }, { status: 404 })
  if (draft.status !== 'pending') return NextResponse.json({ error: `That draft was already ${draft.status}.` }, { status: 409 })
  const siteId = rows[0].site_id

  // At most once. Two agents (or two tabs) pressing Send together both pass
  // the pending check above; the attachment read-back and the Gmail call that
  // follow take seconds, so both used to send (reviewer, 2 Dec 2026). Each
  // request writes a claim, reads the claims back, and goes on only if its own
  // is the first live one. A claim is released when the request fails, and
  // one older than ten minutes (past maxDuration) counts as dead.
  const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  await writeControlRow({ sessionId: id, siteId, role: DRAFT_CLAIM_ROLE, message: JSON.stringify({ draftId, token, by: access.member.email, at: new Date().toISOString() }) })
  const { data: claimRows } = await supabase.from('chat_logs').select('id, message, created_at')
    .eq('session_id', id).eq('role', DRAFT_CLAIM_ROLE).order('created_at', { ascending: true }).order('id', { ascending: true }).limit(500)
  const claims = (claimRows ?? []).map((r) => { try { return JSON.parse(r.message) as { draftId?: string; token?: string; at?: string; released?: boolean } } catch { return null } })
    .filter((c): c is { draftId: string; token: string; at: string; released?: boolean } => !!c && c.draftId === draftId && typeof c.token === 'string')
  const released = new Set(claims.filter((c) => c.released).map((c) => c.token))
  const firstLive = claims.find((c) => !c.released && !released.has(c.token) && Date.now() - Date.parse(c.at) < 10 * 60_000)
  if (firstLive?.token !== token) {
    await writeControlRow({ sessionId: id, siteId, role: DRAFT_CLAIM_ROLE, message: JSON.stringify({ draftId, token, released: true, at: new Date().toISOString() }) })
    return NextResponse.json({ error: 'Someone is already sending or discarding this draft. Reload to see it.' }, { status: 409 })
  }
  let finished = false
  try {
    const res = await decide()
    finished = finished || res.ok
    return res
  } finally {
    if (!finished) await writeControlRow({ sessionId: id, siteId, role: DRAFT_CLAIM_ROLE, message: JSON.stringify({ draftId, token, released: true, at: new Date().toISOString() }) })
  }

  async function decide(): Promise<NextResponse> {
  if (!draft || !access.ok) return NextResponse.json({ error: 'That draft is not on this lead.' }, { status: 404 })
  // The lead's own team: its workspace for the signature and the push, and
  // its public host for the logo and the open pixel (lib/quotebot.ts).
  const team = botTeamFor(siteId)
  const by = access.member.email
  const decidedAt = new Date().toISOString()
  const ledger = (entry: Record<string, unknown>) => writeControlRow({ sessionId: id, siteId, role: CRM_BOT_ROLE, message: JSON.stringify(entry) })
  const revise = (patch: Partial<BotDraft>) => writeControlRow({ sessionId: id, siteId, role: CRM_BOT_DRAFT_ROLE, message: JSON.stringify({ ...draft, ...patch }) })

  if (action === 'discard') {
    await revise({ status: 'discarded', by, decidedAt, why: String(body.why ?? '').slice(0, 200) || undefined })
    await ledger({ step: draft.step, state: 'skipped', at: decidedAt, why: `draft discarded by ${by}`, to: draft.to, agent: draft.agent, inboundId: draft.inboundId })
    return NextResponse.json({ ok: true, status: 'discarded' })
  }

  const sees = canSeeContacts(access.member)
  // The formatted body, sanitised, and the text it says. A member who may not
  // see contacts was shown a scrubbed draft: formatting laid over "••••••"
  // would send the mask to the customer, so theirs falls back to the stored
  // text like the plain path below.
  const cleanHtml = String(body.html ?? '').trim() ? sanitizeHtml(String(body.html)) : ''
  const htmlText = cleanHtml ? draftHtmlToText(cleanHtml) : ''
  const useHtml = !!htmlText && (sees || !htmlText.includes('••••••'))
  // An agent who may not see contacts changed the message but it still holds
  // the mask: sending the stored text instead would silently throw their edit
  // away (reviewer, 2 Dec 2026). Say so and let them fix it.
  if (!sees && htmlText && htmlText.includes('••••••')) {
    return NextResponse.json({ error: 'Your edited message still contains a hidden contact (••••••). Remove that part, or undo your changes to send the original draft.' }, { status: 409 })
  }
  const posted = useHtml ? htmlText : String(body.text ?? '').trim()
  // Anything still carrying the mask placeholder is the scrubbed copy coming
  // back; send the stored text instead of "••••••".
  const text = (posted && (sees || !posted.includes('••••••')) ? posted : '') || draft.text
  // The agent may trim the Cc list on the card; only addresses, at most six.
  // A member who may not see contacts (lib/pii.ts) was shown a masked Cc, so
  // whatever the browser posts back is not an address list: the stored one is
  // used as it stands. Likewise text/subject: theirs came scrubbed, so an
  // unchanged scrubbed copy must not replace the real one.
  const cc = (sees && typeof body.cc === 'string' ? body.cc : draft.cc ?? '').match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)?.slice(0, 6).join(', ') ?? ''
  const postedSubject = String(body.subject ?? '').trim().slice(0, 200)
  const subject = (postedSubject && (sees || !postedSubject.includes('••••••')) ? postedSubject : '') || draft.subject
  if (text.length > 20000) return NextResponse.json({ error: 'That message is too long to send.' }, { status: 400 })
  const cfg = googleConfig(PUBLIC_BASE)
  if (!cfg) return NextResponse.json({ error: 'Google OAuth is not configured' }, { status: 503 })

  // Attachments: only files uploaded for THIS lead (the upload route writes
  // them under <site>/<lead>/), read back and measured here rather than
  // trusting the sizes the browser reported.
  const safe = (v: string) => (v || 'x').replace(/[^a-zA-Z0-9_-]/g, '')
  const own = `${safe(access.siteId)}/${safe(id)}/out-`
  const attachments = parseEmailAttachments(body.attachments).slice(0, MAX_EMAIL_ATTACHMENTS)
  const files: { name: string; mime: string; bytes: Uint8Array }[] = []
  let totalBytes = 0
  for (const a of attachments) {
    if (!a.path.startsWith(own)) {
      return NextResponse.json({ error: `"${a.name}" was not attached on this lead. Remove it and attach it again.` }, { status: 400 })
    }
    const { data: blob, error: dlErr } = await supabase.storage.from(EMAIL_ATTACHMENT_BUCKET).download(a.path)
    if (dlErr || !blob) {
      return NextResponse.json({ error: `"${a.name}" could not be read back. Remove it and attach it again.` }, { status: 400 })
    }
    const bytes = new Uint8Array(await blob.arrayBuffer())
    totalBytes += bytes.byteLength
    if (totalBytes > MAX_EMAIL_ATTACHMENTS_TOTAL) {
      return NextResponse.json({ error: `Those attachments come to more than ${humanSize(MAX_EMAIL_ATTACHMENTS_TOTAL)}, which Gmail will refuse. Remove one or send a download link.` }, { status: 413 })
    }
    a.size = bytes.byteLength
    files.push({ name: a.name, mime: a.mime, bytes })
  }

  // The lead's current owner sends it, not whoever the bot picked when it drafted
  // (lib/leadsender.ts) — a lead handed to another agent leaves from their mailbox.
  const sender = await currentSender(id, siteId, draft.agent, draft.from, cfg)
  const sig = await buildSendSignature({ memberEmail: sender.agent, workspace: team.workspace, siteId, from: sender.from, base: team.base })
  const emailId = newEmailId()
  const finalText = sig.text ? `${text}\n\n${sig.text}` : text
  const finalHtml = `${useHtml ? cleanHtml : emailHtml(text)}${sig.html}${openPixelHtml(team.base, id, emailId)}`
  const thread = draft.step === 'reply' && draft.inboundId ? await threadContextFor(id, draft.inboundId) : null

  let sent
  try {
    sent = await sendEmail(sender.agent, cfg, {
      from: sender.from, to: draft.to, cc: cc || undefined, subject, body: finalText, html: finalHtml,
      threadId: sender.moved ? undefined : thread?.threadId, inReplyTo: thread?.inReplyTo, references: thread?.references,
      attachments: files.length ? files : undefined,
    }, true)
  } catch (e) {
    const why = e instanceof GmailAuthError ? `${sender.agent}'s Gmail needs reconnecting` : (e instanceof Error ? e.message : 'Gmail rejected the message')
    return NextResponse.json({ error: why }, { status: 502 })
  }
  // From here on the email has gone: whatever happens below, the claim must
  // never be released, or a retry would send it a second time.
  finished = true

  const at = new Date().toISOString()
  // bot:true keeps the follow-up chain alive (a human email would stop it);
  // sentBy is the mailbox it left from. The reviewer is on the draft row.
  const entry: CrmEmailEntry = {
    id: emailId, sentBy: sender.agent, from: sender.from, to: draft.to, cc: cc || undefined, subject,
    body: finalText, html: finalHtml, snippet: makeSnippet(text), at,
    gmailId: sent.id, threadId: sent.threadId, messageId: sent.messageId,
    direction: 'outbound', bot: true,
    ...(body.aiUsed === true ? { aiUsed: true } : {}),
    attachments: attachments.length ? attachments : undefined,
  }
  // reviewedBy: a person read and sent it — Opportunities counts it as a human reply.
  await writeControlRow({ sessionId: id, siteId, role: CRM_EMAIL_ROLE, message: JSON.stringify({ ...entry, reviewedBy: by }) })
  // What the agent did to it, kept on the draft: lib/botlearn.ts reads the
  // first and the sent TEXT, so a reworded draft counts as edited whether or
  // not it was also formatted, and one that was only made bold does not.
  // List markers are normalised too: the editor writes "1. " and "- " where
  // the assistant may have written "1)" or "•", which is not a rewording.
  const norm = (v: string) => v.replace(/^\s*(?:[-•*]|\d{1,2}[.)])\s+/gm, '').replace(/\s+/g, ' ').trim()
  const reworded = norm(text) !== norm(draft.text)
  const formatted = useHtml && hasFormatting(cleanHtml)
  await revise({
    // Unreworded: keep the bot's own text on the revision, so a draft that was
    // only formatted (and had its list markers redrawn) never reads as edited.
    status: 'sent', by, decidedAt: at, sentEmailId: emailId, text: reworded ? text : draft.text, subject, cc: cc || undefined,
    edited: reworded || undefined, formatted: formatted || undefined, aiUsed: body.aiUsed === true || undefined,
    attachments: attachments.length ? attachments.map((a) => a.name) : undefined,
  })
  // On the timeline, in both front ends, without a new kind of row: a note
  // saying the draft was changed before it went and which files went with it.
  if (reworded || formatted || attachments.length) {
    const did = [reworded ? 'reworded' : '', formatted ? 'formatted' : ''].filter(Boolean).join(' and ')
    const note: CrmNoteEntry = {
      id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      body: `Draft reply ${did ? `${did} before sending` : 'sent'}${attachments.length ? `${did ? ', ' : ' '}with ${attachments.length === 1 ? 'an attachment' : `${attachments.length} attachments`}: ${attachments.map((a) => a.name).join(', ')}` : ''}.`.slice(0, 600),
      author: by, at,
    }
    await writeControlRow({ sessionId: id, siteId, role: CRM_NOTE_ROLE, message: JSON.stringify(note) })
  }
  await ledger({ step: draft.step, state: 'sent', at, to: draft.to, agent: sender.agent, from: sender.from, complete: draft.complete, missing: draft.missing, emailId, inboundId: draft.inboundId })

  if (draft.step === 'first') {
    await applyStageChange({ leadId: id, siteId, stage: 'contacted', previous: 'new', actorEmail: by })
    if (draft.chatSessionId) await applyStageChange({ leadId: draft.chatSessionId, siteId, stage: 'contacted', previous: 'new', actorEmail: by })
  } else {
    await markThreadRepliesRead(id, siteId, sent.threadId, by)
  }
  if (draft.complete) {
    const task: CrmTaskEntry = {
      id: newTaskId(),
      title: `Send the price quote — ${draft.to} gave size, style and quantity`.slice(0, 200),
      type: 'email', due_at: new Date(Date.now() + 3 * 3600 * 1000).toISOString(),
      assignee: sender.agent, status: 'open', created_by: BOT_ACTOR, created_at: at,
    }
    await writeControlRow({ sessionId: id, siteId, role: CRM_TASK_ROLE, message: JSON.stringify(task) })
    if (sender.agent !== by) {
      await sendPushToMember(sender.agent, team.workspace, { title: 'Quote ready to price', body: `${draft.to} sent everything. Send the price.`, url: `/leads/${encodeURIComponent(id)}`, tag: `quotebot-${id}` }).catch(() => 0)
    }
  }
  return NextResponse.json({ ok: true, status: 'sent', emailId })
  }
}
