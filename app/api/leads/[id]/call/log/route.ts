import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { guardLeadAccess, writeControlRow } from '@/lib/leadrecord'
import { CRM_CALL_ROLE } from '@/lib/crm'
import { siteWorkspace } from '@/lib/workspaces'
import { buildManualCall, closeCallbackTasks, missedCallsApply } from '@/lib/missedcall'

export const dynamic = 'force-dynamic'

// "Log a call" (ported from WizPack): a call the agent made or took on their
// own phone, saved as a real call record — a crm_call row like the ones Twilio
// writes, marked `manual: true` — so the timeline shows it with the phone
// icon, the lead's missed call counts as called back, its callback task
// closes, and every "has a person answered?" check (quote bot, WhatsApp
// assistant, first response) counts it as the agent's contact. Nothing is
// dialled and nobody is messaged.
//
// Packaging + ZeeDesk leads only: a sports lead is refused here as well as
// having no button, so the sports record is unchanged.
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const member = await getMember(req)
  const access = await guardLeadAccess(member, id, 'calls')
  if (!access.ok) return NextResponse.json({ error: 'Not allowed' }, { status: access.status })
  if (!missedCallsApply(siteWorkspace(access.siteId))) {
    return NextResponse.json({ error: 'Not available for this workspace' }, { status: 403 })
  }

  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const built = buildManualCall(body && typeof body === 'object' ? body : {}, access.member.email)
  if (!built.ok) return NextResponse.json({ error: built.error }, { status: 400 })

  const { error } = await writeControlRow({ sessionId: id, siteId: access.siteId, role: CRM_CALL_ROLE, at: built.row.at, message: JSON.stringify(built.row) })
  if (error) return NextResponse.json({ error: 'The call did not save. Try again.' }, { status: 500 })
  const closed = await closeCallbackTasks(id, access.siteId, access.member.email)
  return NextResponse.json({ ok: true, call: built.row, closedTasks: closed })
}
