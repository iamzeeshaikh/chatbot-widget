import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { guardLeadAccess } from '@/lib/leadrecord'
import { composeForLead, checkComposeText } from '@/lib/askleadload'
import { COMPOSE_ACTIONS, type ComposeAction } from '@/lib/askleadops'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// The AI control in the lead's email composer and bot-draft card
// (lib/askleadops.ts). Returns ONE suggested email for the editor; it never
// sends and never writes to the lead. A suggestion that still breaks a figure
// rule comes back with `problem` set, and the UI will not offer it as-is.
export async function POST(req: NextRequest) {
  const member = await getMember(req)
  const body = await req.json().catch(() => null)
  const leadId = typeof body?.leadId === 'string' ? body.leadId : ''
  const access = await guardLeadAccess(member, leadId, 'askops')
  if (!access.ok) return NextResponse.json({ error: access.status === 401 ? 'Unauthorized' : 'You cannot open this lead.' }, { status: access.status })
  // The agent edited a suggestion the rules rejected: check the edit, no model call.
  if (body?.action === 'check') {
    const text = typeof body?.text === 'string' ? body.text.slice(0, 6000) : ''
    if (!text.trim()) return NextResponse.json({ error: 'Nothing to check.' }, { status: 400 })
    const c = await checkComposeText(access.member, leadId, text)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: c.status })
    return NextResponse.json({ html: c.html, text: c.text, problem: c.problem ?? null })
  }
  const action = (COMPOSE_ACTIONS as readonly string[]).includes(body?.action) ? body.action as ComposeAction : null
  if (!action) return NextResponse.json({ error: 'Pick what the assistant should do.' }, { status: 400 })
  const instruction = typeof body?.instruction === 'string' ? body.instruction.trim().slice(0, 500) : ''
  if (action === 'custom' && !instruction) return NextResponse.json({ error: 'Type what the assistant should do.' }, { status: 400 })
  const draftText = typeof body?.draftText === 'string' ? body.draftText.slice(0, 6000) : ''
  if (action !== 'write' && action !== 'answer' && action !== 'custom' && !draftText.trim()) {
    return NextResponse.json({ error: 'There is no draft to change yet. Use "Write a reply" first.' }, { status: 400 })
  }
  try {
    const r = await composeForLead(access.member, leadId, action, instruction, draftText)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
    return NextResponse.json({ html: r.html, text: r.text, problem: r.problem ?? null })
  } catch (e) {
    console.error('[ask/compose] failed:', e)
    return NextResponse.json({ error: 'The assistant is not available right now. Please try again in a minute.' }, { status: 500 })
  }
}
