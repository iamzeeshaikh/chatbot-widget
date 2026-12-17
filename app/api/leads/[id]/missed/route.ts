import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { guardLeadAccess, writeControlRow } from '@/lib/leadrecord'
import { readMissedPin, writeMissedPin } from '@/lib/missedlead'
import { getAssignment, setAssignment } from '@/lib/assignment'
import { botTeamFor, isAway } from '@/lib/quotebot'
import { loadAgentOffSafe } from '@/lib/agentoff'
import { isQuoteSessionId } from '@/lib/quoteintake'
import { CRM_TASK_ROLE, newTaskId, type CrmTaskEntry } from '@/lib/tasks'
import { sendPushToMember } from '@/lib/push'
import { siteWorkspace, defaultOwnerForSite } from '@/lib/workspaces'
import { formatDateTime } from '@/lib/datetime'
import { supabase } from '@/lib/supabase'
import { siblingSession } from '@/lib/leadtier'

export const dynamic = 'force-dynamic'

// "Missed — reply now" (lib/missedlead.ts). GET: is this lead pinned. POST
// (admins): pin it — the lead gets an owner if it has none (the late-lead
// routing the quote bot uses: its team's late owner, skipping anyone on
// leave), an urgent task for that owner and a push. DELETE: anyone who can
// open the lead may clear it by hand (e.g. it was answered from Gmail). The
// pin also clears itself on the first email to the customer. Nobody is
// emailed by any of this.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const access = await guardLeadAccess(await getMember(req), id, 'records')
  if (!access.ok) return NextResponse.json({ error: 'Not allowed' }, { status: access.status })
  return NextResponse.json({ ok: true, pin: await readMissedPin(id, access.siteId) })
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const access = await guardLeadAccess(await getMember(req), id, 'records')
  if (!access.ok) return NextResponse.json({ error: 'Not allowed' }, { status: access.status })
  if (access.member.role !== 'admin') return NextResponse.json({ error: 'Only an admin can pin a missed lead.' }, { status: 403 })
  const body = await req.json().catch(() => ({}))
  const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 300) : ''
  const by = access.member.email
  const siteId = access.siteId

  // Whose lead: the current owner, else the late-lead routing.
  let owner = (await getAssignment(id)) ?? defaultOwnerForSite(siteId)
  let assigned = false
  if (!owner) {
    const team = botTeamFor(siteId)
    const off = await loadAgentOffSafe()
    const now = new Date()
    owner = !isAway(team.lateOwner, now, off) ? team.lateOwner : (team.agents.find((a) => !isAway(a, now, off)) ?? team.lateOwner)
    await setAssignment(id, siteId, owner)
    assigned = true
  }
  // A chat lead is two records; the leads list reads the owner off the chat
  // one, so give it the same owner when it has none (as the quote bot does).
  const sib = await siblingSession(id).catch(() => null)
  if (sib && owner && !(await getAssignment(sib))) { await setAssignment(sib, siteId, owner); assigned = true }

  const { error, pin } = await writeMissedPin({ sessionId: id, siteId, on: true, by, reason: reason || undefined })
  if (error) return NextResponse.json({ error }, { status: 500 })

  let name = id, wrote = ''
  if (isQuoteSessionId(id)) {
    const { data } = await supabase.from('leads').select('name, email, created_at').eq('id', id.slice('quote-'.length)).maybeSingle()
    name = String(data?.name || data?.email || id)
    wrote = data?.created_at ? formatDateTime(String(data.created_at)) : ''
  }
  let taskId: string | null = null
  if (body?.task !== false) {
    const at = new Date().toISOString()
    const task: CrmTaskEntry = {
      id: newTaskId(),
      title: `Missed lead — reply now: ${name}${wrote ? ` wrote on ${wrote}` : ''}; ZeeOps filed it late`.slice(0, 200),
      type: 'email', due_at: at, assignee: owner, status: 'open', created_by: by, created_at: at, urgent: true,
    }
    const t = await writeControlRow({ sessionId: id, siteId, role: CRM_TASK_ROLE, at, message: JSON.stringify(task) })
    if (!t.error) taskId = task.id
  }
  const ws = siteWorkspace(siteId)
  const pushed = ws ? await sendPushToMember(owner, ws, {
    title: 'Missed lead — reply now',
    body: `${name}${wrote ? ` wrote on ${wrote}` : ''}. ZeeOps filed it late; it is at the top of your leads.`.slice(0, 180),
    url: `/leads/${encodeURIComponent(id)}`, tag: `missed-${id}`, sticky: true,
  }).catch(() => 0) : 0
  return NextResponse.json({ ok: true, pin, owner, assigned, taskId, pushed })
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const access = await guardLeadAccess(await getMember(req), id, 'records')
  if (!access.ok) return NextResponse.json({ error: 'Not allowed' }, { status: access.status })
  const { error } = await writeMissedPin({ sessionId: id, siteId: access.siteId, on: false, by: access.member.email })
  if (error) return NextResponse.json({ error }, { status: 500 })
  return NextResponse.json({ ok: true, pin: null })
}
