import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { getMember, canAccessSite } from '@/lib/auth'
import { ownsSession } from '@/lib/ownleads'
import { LEAD_STATUS_ROLE, isLeadStatus } from '@/lib/leadstatus'
import { resolveLeadSite } from '@/lib/leadrecord'

// Set a lead's pipeline status (new/contacted/quoted/won/lost) — appended as a
// chat_logs control row; the latest row per session wins.
export async function POST(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { sessionId, siteId, status } = await req.json()
  if (!sessionId || !siteId || !isLeadStatus(status)) {
    return NextResponse.json({ error: 'Missing or invalid fields' }, { status: 400 })
  }
  // The site in the body is only the caller's word. On its own it let a member
  // name one of their own sites beside ANOTHER team's session id, and the row
  // is read back by session id alone (billing, the stage fold), so it changed
  // that team's lead. The record's own site decides, as on every /api/leads
  // route. Every lead this is called for resolves: a chat lead has its capture
  // row and a quote lead its `leads` row, so a record that does not is refused.
  const real = await resolveLeadSite(String(sessionId))
  if (!real) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!canAccessSite(member, real.siteId)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  // Own-leads-only (lib/ownleads.ts): only a chat already assigned to him —
  // he cannot claim the queue or a colleague's chat.
  if (!canAccessSite(member, siteId) || !(await ownsSession(member, sessionId))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { error } = await supabase.from('chat_logs').insert({
    // The record's own site, never the body's word (14 Dec 2026).
    site_id: real.siteId,
    session_id: sessionId,
    role: LEAD_STATUS_ROLE,
    message: JSON.stringify({ status, by: member.email, at: new Date().toISOString() }),
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
