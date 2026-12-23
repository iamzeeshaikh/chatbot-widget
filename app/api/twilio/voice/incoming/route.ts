import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { twilioAuth, twilioConfig, verifyTwilioSignature, workspaceForBusinessNumber } from '@/lib/twilio'
import { identityFor, voiceTokenConfig } from '@/lib/voicetoken'
import { findLeadByPhone } from '@/lib/inbound'
import type { Workspace } from '@/lib/workspaces'
import { voicemailTwiml } from '@/lib/voicemail'
import { recordAttrs, RECORDING_NOTICE } from '@/lib/callrecording'
import { HARDCODED_ACCOUNTS } from '@/lib/auth'
import { fileMissedCall } from '@/lib/missedcall'
import { sealCallCard } from '@/lib/callcard'
import { missedCallsApply } from '@/lib/missedcallcore'
import { workspaceKind } from '@/lib/workspaces'
import { ringableNow } from '@/lib/callreadyload'

export const dynamic = 'force-dynamic'

// Somebody dialled the business number.
//
// WHAT HAPPENS, in order:
//   1. every agent's BROWSER rings, for 20 seconds — whoever has the dashboard
//      open picks up and talks from the tab;
//   2. nobody answers → the greeting plays and a message is taken.
//
// No mobile is ever rung. That is a decision, not an omission: the owner does
// not want calls forwarded to his own line, and the agents are remote, so the
// dashboard is the phone. The voicemail is the floor beneath it — before this
// endpoint existed, an unconfigured Twilio number played Twilio's own demo
// recording to whoever called, which is worse than not answering.
//
// ── The customer's number does NOT reach the agent's browser ────────────────
// This is the part that is easy to get wrong. By default the client leg's
// `From` is the caller's own number, and the Voice SDK hands that straight to
// page JavaScript — which would undo the whole contact-privacy rule in one
// attribute. So `callerId` is pinned to the BUSINESS number, and what the agent
// actually needs (who is calling, and which lead to open) travels as named
// parameters instead: a name, and a lead id. Never a number.
const RING_SECONDS = 20
/** Twilio allows ten legs in one Dial; the cap is here so a workspace that
 *  grows to fifty members does not produce a rejected TwiML document. */
const MAX_CLIENT_LEGS = 8

function xml(body: string): NextResponse {
  return new NextResponse(body, { headers: { 'Content-Type': 'text/xml' } })
}

function escapeXml(v: string): string {
  return v.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c] ?? c))
}

/** Every member who could pick up — the workspace whose number was dialled,
 *  and only that one. */
async function ringableAgents(workspace: Workspace): Promise<string[]> {
  // Packaging + ZeeDesk (ported from WizPack, 22 Dec 2026): a computer whose
  // phone says it is off is skipped and working phones come first, so the
  // eight legs go to browsers that can ring (lib/callready.ts orderRingable).
  // If that read fails, the list below is used exactly as before. Sports:
  // unchanged.
  if (workspaceKind(workspace) === 'packaging') {
    try {
      const list = await ringableNow(workspace)
      console.log(`[ring] ${workspace}: ${list.length} browser leg(s)`)
      return list
    } catch (e) {
      console.error('[ring] phone states could not be read, ringing the plain list:', e instanceof Error ? e.message : e)
    }
  }
  const { data } = await supabase
    .from('members').select('email').eq('workspace', workspace).limit(MAX_CLIENT_LEGS)
  // Own-leads-only members ring too (owner 2026-12-16: Mark must get inbound
  // calls). Answering a call shows no lead list; the lead itself still follows
  // lib/ownleads.ts once it exists.
  const emails = (data ?? []).map((m) => String(m.email || '').toLowerCase()).filter((e) => e)
  const builtin = HARDCODED_ACCOUNTS.find((a) => a.workspace === workspace)?.email
  if (builtin && !emails.includes(builtin) && emails.length < MAX_CLIENT_LEGS) emails.push(builtin)
  return emails
}

export async function POST(req: NextRequest) {
  const auth = twilioAuth()
  if (!auth) return xml('<Response><Say>This service is not configured.</Say></Response>')

  const raw = await req.text()
  const params: Record<string, string> = {}
  for (const [k, v] of new URLSearchParams(raw)) params[k] = v

  const proto = req.headers.get('x-forwarded-proto') ?? 'https'
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? ''
  const url = `${proto}://${host}${req.nextUrl.pathname}${req.nextUrl.search}`
  if (!verifyTwilioSignature(auth.token, url, params, req.headers.get('x-twilio-signature') ?? '')) {
    return new NextResponse('Bad signature', { status: 403 })
  }

  const origin = `${proto}://${host}`
  // WHO called has to travel in the callback URL. Twilio's recording callback
  // carries RecordingSid, CallSid and a duration — and NOT `From`, which is the
  // one field the CRM needs to know whose lead this voicemail belongs to. The
  // first version read `From` there, found nothing, and dropped every voicemail
  // in silence. The signature covers the query string too, so this stays
  // verifiable.
  const caller = params.From ?? ''
  // WHOSE line was dialled. The two businesses share an account, so the number
  // is the only thing that says which of them this caller wanted — and getting
  // it wrong would ring the other company's agents and file the lead there.
  const workspace = workspaceForBusinessNumber(params.To)
  const cfg = workspace ? twilioConfig(workspace) : null
  if (!workspace || !cfg) {
    return xml(`<Response><Say voice="Polly.Joanna">This number is not in service.</Say><Hangup /></Response>`)
  }

  // Without a TwiML App there is no softphone to ring, so this is voicemail-
  // only — exactly as it behaved before the softphone existed.
  const agents = voiceTokenConfig() ? await ringableAgents(workspace) : []
  if (agents.length === 0) {
    // Nobody to ring: the call is already a missed one, voicemail or not.
    // Packaging + ZeeDesk only — fileMissedCall refuses a sports number.
    await fileMissedCall({ caller, called: params.To || '', callSid: params.CallSid ?? '' })
      .catch((e) => console.error('[missed-call] incoming', e))
    return xml(`<Response>${voicemailTwiml(origin, caller, params.To || req.nextUrl.searchParams.get('to') || '')}</Response>`)
  }

  // Who is calling, for the agent's screen. Looked up but never created: a
  // spam call that rings out must not leave a lead behind.
  const known = caller ? await findLeadByPhone(caller, workspace) : null
  const label = known?.name?.trim() || 'New caller'

  // Packaging + ZeeDesk: an encrypted card token (caller + dialled number, 15
  // minutes) so the popup can ask /api/calls/caller who is ringing, as the
  // signed-in member (lib/callerid.ts). Opaque to the browser: the number is
  // still not a readable parameter. Sports gets no token and is unchanged.
  const card = missedCallsApply(workspace) && caller ? sealCallCard(caller, params.To || '') : ''

  const after = `${origin}/api/twilio/voice/incoming/after?from=${encodeURIComponent(caller)}`
  const legs = agents.map((email) => (
    `<Client>`
    + `<Identity>${escapeXml(identityFor(email))}</Identity>`
    + `<Parameter name="leadName" value="${escapeXml(label)}" />`
    + (known ? `<Parameter name="leadId" value="${escapeXml(known.sessionId)}" />` : '')
    + (card ? `<Parameter name="callCard" value="${escapeXml(card)}" />` : '')
    + `</Client>`
  )).join('')

  return xml(
    '<Response>'
    // Said BEFORE the browsers are rung, so the caller hears it whether or not
    // anybody picks up — and hears it once, rather than again on the voicemail.
    + RECORDING_NOTICE
    // answerOnBridge: the caller hears ringing rather than silence while the
    // browsers are being tried.
    + `<Dial timeout="${RING_SECONDS}" answerOnBridge="true" callerId="${escapeXml(cfg.phoneNumber)}"`
    + ` action="${escapeXml(after)}" method="POST"`
    // The lead is not known yet — an inbound caller may have no record at all
    // until this call creates one — so the recording is filed by NUMBER, the
    // same way the voicemail and the answered-call handler file theirs.
    + recordAttrs(origin, { from: caller, to: params.To || '' })
    + '>'
    + legs
    + '</Dial>'
    + '</Response>',
  )
}
