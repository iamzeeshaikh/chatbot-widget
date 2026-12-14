import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { maybeCaptureLead } from '@/lib/leadtracking'
import { isRetiredLeadSite } from '@/lib/workspaces'
import { isTestSubmission } from '@/lib/quoteintake'
import { visitorGate, isVisitorSessionId, existingSessionSite } from '@/lib/visitorgate'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders })
}

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json()
    // Strings only, and of a sane length: this endpoint is public and its row
    // becomes a lead every agent works (14 Dec 2026). Cut, never refused, so a
    // real enquiry with a long message still arrives.
    const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : v == null ? undefined : String(v).slice(0, max))
    const siteId = str(raw?.siteId, 100) ?? ''
    let sessionId = str(raw?.sessionId, 120) || undefined
    const name = str(raw?.name, 200)
    const email = str(raw?.email, 320)
    const phone = str(raw?.phone, 60)
    let message = str(raw?.message, 20000)

    if (!siteId) {
      return NextResponse.json({ error: 'siteId required' }, { status: 400, headers: corsHeaders })
    }

    // One of our sites (lib/visitorgate.ts). A submission from a blocked IP or
    // from a country the widget is hidden in is KEPT and labelled: the chat
    // drops those, but a lead is never thrown away on a guess about who sent it.
    const gate = await visitorGate(req, siteId, null, { geo: 'label' })
    if (!gate.ok) {
      return gate.silent
        ? NextResponse.json({ success: true }, { headers: corsHeaders })
        : NextResponse.json({ error: gate.error }, { status: gate.status, headers: corsHeaders })
    }
    // The session only links the lead to its chat for billing. One that is not a
    // visitor's, or belongs to another site's chat, is left off; the lead itself
    // is still stored.
    if (sessionId && (!isVisitorSessionId(sessionId) || ((await existingSessionSite(sessionId)) ?? siteId) !== siteId)) {
      sessionId = undefined
    }
    if (gate.geoBlocked) {
      message = `${message ?? ''}\n\nPossible spam: sent from ${gate.country}, a country the chat widget is hidden in.`.trim()
    }
    if (gate.ipBlocked) {
      message = `${message ?? ''}\n\nPossible spam: sent from an IP address an agent has blocked.`.trim()
    }

    // Partnership ended for this site: tell the widget it succeeded (the
    // visitor did nothing wrong) but record nothing. Existing leads stay.
    if (isRetiredLeadSite(siteId)) {
      return NextResponse.json({ success: true }, { headers: corsHeaders })
    }

    // Our own tests (a "TEST …" name, an owner's Gmail, an address at one of
    // our sites) are acknowledged and not recorded, like a retired site.
    if (isTestSubmission(name, email, phone, String(message ?? ''))) {
      return NextResponse.json({ success: true, test: true }, { headers: corsHeaders })
    }

    const { error } = await supabase.from('leads').insert([{ site_id: siteId, name, email, phone, message }])

    if (error) {
      console.error('Lead insert error:', error)
      return NextResponse.json({ error: 'Failed to save lead' }, { status: 500, headers: corsHeaders })
    }

    // Billing lead-capture: the lead form gives us an explicit email/name/phone.
    // Records once per conversation on lead-tracked sites. Non-fatal.
    if (sessionId) {
      await maybeCaptureLead({ sessionId, siteId, email, name, phone })
    }

    return NextResponse.json({ success: true }, { headers: corsHeaders })
  } catch (err) {
    console.error('Lead error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders })
  }
}
