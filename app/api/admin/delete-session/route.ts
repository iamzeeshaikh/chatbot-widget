import { NextRequest, NextResponse } from 'next/server'
import { supabase, fetchAllPagesSerial } from '@/lib/supabase'
import { getMember, siteScope } from '@/lib/auth'

export const dynamic = 'force-dynamic'

export async function DELETE(req: NextRequest) {
  try {
    const member = await getMember(req)
    if (!member) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    // ADMINS ONLY (2026-08-29). This is the most destructive button in the
    // product and it did not look like it: chat_logs holds the conversation AND
    // every CRM control row keyed to that session, so deleting a session takes
    // the lead's notes, stage history and email record with it. Nothing comes
    // back. Site scope alone was not enough of a guard for that.
    if (member.role !== 'admin') {
      return NextResponse.json({ error: 'Only an admin can delete a conversation.' }, { status: 403 })
    }

    let { sessionIds } = await req.json()
    if (!Array.isArray(sessionIds) || sessionIds.length === 0) {
      return NextResponse.json({ error: 'sessionIds array required' }, { status: 400 })
    }

    // Standard members may only delete sessions belonging to their sites.
    const scope = await siteScope(member)
    if (scope) {
      // Paged: every row of the selected sessions is more than one 1,000-row
      // response once a few long chats are picked, and a session left out of
      // it was silently not deleted.
      const rows = await fetchAllPagesSerial<{ session_id: string; site_id: string }>(() => supabase
        .from('chat_logs')
        .select('session_id, site_id')
        .in('session_id', sessionIds)
        .order('id', { ascending: true }), 200000)
      // EVERY row of a session must be on one of this admin's sites, not just
      // one of them (14 Dec 2026): the delete takes all of a session's rows, and
      // a single row planted with the admin's own site id on another team's
      // chat or lead used to be enough to wipe that team's record.
      const outside = new Set(rows.filter((r) => !scope.has(r.site_id)).map((r) => r.session_id))
      const allowed = new Set(rows.filter((r) => scope.has(r.site_id) && !outside.has(r.session_id)).map((r) => r.session_id))
      sessionIds = sessionIds.filter((id: string) => typeof id === 'string' && allowed.has(id))
      if (sessionIds.length === 0) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    // chat_logs holds messages AND the 'mode' control rows, so this clears both.
    await supabase.from('chat_logs').delete().in('session_id', sessionIds)

    return NextResponse.json({ ok: true, deleted: sessionIds.length })
  } catch (err) {
    console.error('Delete session error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
