import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { hasFeature } from '@/lib/workspaces'
import { loadAskSnapshot, answerAsk, type AskFile, type AskTurn } from '@/lib/askopsload'
import {
  buildAskPrompts, greetingFor, headlineFor, askScope,
  ASK_MAX_QUESTION, ASK_FILE_TYPES, ASK_MAX_FILES, ASK_MAX_FILE_BYTES, ASK_MAX_TOTAL_BYTES,
} from '@/lib/askops'
import { guardLeadAccess } from '@/lib/leadrecord'
import { loadLeadAsk, answerLeadAsk } from '@/lib/askleadload'
import { buildLeadPrompts, leadHeadline } from '@/lib/askleadops'

export const dynamic = 'force-dynamic'
// Cold, the Opportunities loader alone can take ~15 s before the model call.
export const maxDuration = 120

// Ask ZeeOps (lib/askops.ts): the AI box for the packaging sales agents.
// GET  → the greeting, the state of the member's day and ten ready questions,
//        all built in code from their snapshot (no model call).
// POST → one answer from the model, from that same scoped snapshot.
// The feature is the workspace's, so it is refused here and not only hidden.
// With `leadId` (query on GET, body on POST) both work on that ONE lead
// (lib/askleadops.ts), behind the same per-lead guard every lead route runs.

async function gate(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return { res: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (!hasFeature(member.workspace, 'askops')) {
    return { res: NextResponse.json({ error: 'The assistant is not available for this workspace.' }, { status: 403 }) }
  }
  return { member }
}

const LIMITS = { files: ASK_MAX_FILES, fileBytes: ASK_MAX_FILE_BYTES, totalBytes: ASK_MAX_TOTAL_BYTES, types: ASK_FILE_TYPES }

export async function GET(req: NextRequest) {
  const g = await gate(req)
  if (!g.member) return g.res
  const leadId = req.nextUrl.searchParams.get('leadId')
  if (leadId) {
    const access = await guardLeadAccess(g.member, leadId, 'askops')
    if (!access.ok) return NextResponse.json({ error: 'You cannot open this lead.' }, { status: access.status })
    try {
      const l = await loadLeadAsk(g.member, leadId)
      if (!l.ok) return NextResponse.json({ error: l.error }, { status: l.status })
      return NextResponse.json({ greeting: 'Ask about this lead.', headline: leadHeadline(l.ctx), prompts: buildLeadPrompts(l.ctx), scope: askScope(g.member), limits: LIMITS })
    } catch (e) {
      console.error('[ask] lead context failed:', e)
      return NextResponse.json({ error: 'Could not read this lead just now.' }, { status: 500 })
    }
  }
  try {
    const s = await loadAskSnapshot(g.member)
    return NextResponse.json({
      greeting: greetingFor(s.askedBy, new Date()), headline: headlineFor(s), prompts: buildAskPrompts(s), scope: askScope(g.member),
      limits: { files: ASK_MAX_FILES, fileBytes: ASK_MAX_FILE_BYTES, totalBytes: ASK_MAX_TOTAL_BYTES, types: ASK_FILE_TYPES },
    })
  } catch (e) {
    console.error('[ask] snapshot failed:', e)
    return NextResponse.json({ error: 'Could not read your leads just now.' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const g = await gate(req)
  if (!g.member) return g.res
  const body = await req.json().catch(() => null)
  const question = typeof body?.question === 'string' ? body.question.trim() : ''
  if (!question) return NextResponse.json({ error: 'Type a question first.' }, { status: 400 })
  if (question.length > ASK_MAX_QUESTION) return NextResponse.json({ error: `Keep the question under ${ASK_MAX_QUESTION} characters.` }, { status: 400 })

  const history: AskTurn[] = (Array.isArray(body?.history) ? body.history : [])
    .filter((t: unknown): t is AskTurn => !!t && typeof t === 'object'
      && ((t as AskTurn).role === 'user' || (t as AskTurn).role === 'assistant') && typeof (t as AskTurn).text === 'string' && !!(t as AskTurn).text.trim())
    .slice(-6)
  // The model API wants user and assistant turns to alternate and to end on
  // the agent's answer before the new question; anything else is dropped.
  while (history.length && history[0].role !== 'user') history.shift()
  while (history.length && history[history.length - 1].role !== 'assistant') history.pop()

  const files: AskFile[] = []
  let total = 0
  for (const f of (Array.isArray(body?.files) ? body.files : []) as unknown[]) {
    const o = f as Partial<AskFile>
    if (!o || typeof o.data !== 'string' || typeof o.type !== 'string') continue
    if (files.length >= ASK_MAX_FILES) return NextResponse.json({ error: `Attach at most ${ASK_MAX_FILES} files to one question.` }, { status: 400 })
    if (!(ASK_FILE_TYPES as readonly string[]).includes(o.type)) return NextResponse.json({ error: 'Only images (PNG, JPG, WebP, GIF) and PDF files can be attached.' }, { status: 400 })
    const data = o.data.replace(/^data:[^,]*,/, '').replace(/\s+/g, '')
    if (!/^[A-Za-z0-9+/]+=*$/.test(data)) return NextResponse.json({ error: 'That file could not be read.' }, { status: 400 })
    const size = Math.floor(data.length * 3 / 4)
    if (size > ASK_MAX_FILE_BYTES) return NextResponse.json({ error: `"${String(o.name ?? 'File').slice(0, 60)}" is too large. Each file can be up to ${(ASK_MAX_FILE_BYTES / 1e6).toFixed(1)} MB.` }, { status: 413 })
    total += size
    if (total > ASK_MAX_TOTAL_BYTES) return NextResponse.json({ error: `The files together are too large. Keep them under ${(ASK_MAX_TOTAL_BYTES / 1e6).toFixed(0)} MB in total.` }, { status: 413 })
    files.push({ name: String(o.name ?? 'file'), type: o.type, size, data })
  }

  try {
    const leadId = typeof body?.leadId === 'string' ? body.leadId : ''
    if (leadId) {
      const access = await guardLeadAccess(g.member, leadId, 'askops')
      if (!access.ok) return NextResponse.json({ error: 'You cannot open this lead.' }, { status: access.status })
      const lr = await answerLeadAsk(g.member, leadId, question, history, files)
      if (!lr.ok) return NextResponse.json({ error: lr.error }, { status: lr.status })
      return NextResponse.json({ answer: lr.answer, usedLeads: [] })
    }
    const r = await answerAsk(g.member, question, history, files)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
    return NextResponse.json({ answer: r.answer, usedLeads: r.usedLeads ?? [] })
  } catch (e) {
    console.error('[ask] failed:', e)
    return NextResponse.json({ error: 'The assistant is not available right now. Please try again in a minute.' }, { status: 500 })
  }
}
