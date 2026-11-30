import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { loadLeadRecord, guardLeadAccess } from '@/lib/leadrecord'
import { supabase } from '@/lib/supabase'
import { isQuoteSessionId } from '@/lib/quoteintake'
import { listInvoices } from '@/lib/invoicestore'
import { CONTACT_ROLE, parseContact } from '@/lib/visitor'
import { LEAD_CAPTURE_ROLE, parseLeadCapture } from '@/lib/leadtracking'

export const dynamic = 'force-dynamic'

// The full lead record for /leads/[id]. Access is decided here, on the server —
// a member without access to the lead's site gets 403 whether they clicked a
// link or typed the id.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const member = await getMember(req)
  const access = await guardLeadAccess(member, id, 'records')
  if (!access.ok) {
    return NextResponse.json(
      { error: access.status === 401 ? 'Unauthorized' : access.status === 403 ? 'Forbidden' : 'Not found' },
      { status: access.status },
    )
  }

  const record = await loadLeadRecord(access.member, id)
  if (!record) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({ record })
}

// Delete a whole lead: its `leads` row AND everything filed under its record
// id in chat_logs (the conversation, notes, tasks, stage history, the email and
// WhatsApp record). ADMINS ONLY, like the two older delete routes, and nothing
// comes back. Unlike /api/admin/delete-lead (which removes only the `leads`
// row and leaves the record's rows behind) this is the "remove this lead"
// button of the ZeeDesk record page (owner, 2026-11-30).
//
// A lead that carries an invoice is refused: the invoice may already be with
// the customer or in the sales ledger, and "Not a lead" is the safe mark there.
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const member = await getMember(req)
    const access = await guardLeadAccess(member, id, 'records')
    if (!access.ok) {
      return NextResponse.json(
        { error: access.status === 401 ? 'Unauthorized' : access.status === 403 ? 'Forbidden' : 'Not found' },
        { status: access.status },
      )
    }
    if (access.member.role !== 'admin') {
      return NextResponse.json({ error: 'Only an admin can delete a lead.' }, { status: 403 })
    }
    if ((await listInvoices(id)).length > 0) {
      return NextResponse.json({ error: 'This lead has an invoice. Delete the invoice first, or mark the lead as not a lead.' }, { status: 409 })
    }

    let leadRows = 0
    if (isQuoteSessionId(id)) {
      // An email / form / WhatsApp lead: the record id IS `quote-<leads.id>`.
      const { data, error } = await supabase.from('leads').delete()
        .eq('id', id.slice('quote-'.length)).eq('site_id', access.siteId).select('id')
      if (error) throw error
      leadRows = data?.length ?? 0
    } else {
      // A chat lead: the `leads` row (if the chat produced one) is tied to the
      // conversation only by the address the visitor left, on the same site.
      const { data: rows } = await supabase.from('chat_logs').select('role, message')
        .eq('session_id', id).in('role', [LEAD_CAPTURE_ROLE, CONTACT_ROLE]).limit(500)
      const emails = new Set<string>()
      for (const r of rows ?? []) {
        const e = r.role === LEAD_CAPTURE_ROLE ? parseLeadCapture(r.message)?.email : parseContact(r.message).email
        if (e && e.trim()) emails.add(e.trim().toLowerCase())
      }
      if (emails.size > 0) {
        const { data, error } = await supabase.from('leads').delete()
          .eq('site_id', access.siteId).in('email', [...emails]).select('id')
        if (error) throw error
        leadRows = data?.length ?? 0
      }
    }
    const { data: gone, error } = await supabase.from('chat_logs').delete()
      .eq('session_id', id).eq('site_id', access.siteId).select('id')
    if (error) throw error
    console.log(`lead deleted: ${id} (${access.siteId}) by ${access.member.email}: ${leadRows} lead row(s), ${gone?.length ?? 0} record row(s)`)
    return NextResponse.json({ ok: true, leadRows, recordRows: gone?.length ?? 0 })
  } catch (err) {
    console.error('Delete lead record error:', err)
    return NextResponse.json({ error: 'Could not delete this lead.' }, { status: 500 })
  }
}
