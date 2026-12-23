import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { hasFeature, workspaceKind, workspaceSites, isRetiredLeadSite } from '@/lib/workspaces'
import { dialable } from '@/lib/identity'
import { normaliseDialed, isDialCountry, DEFAULT_DIAL_COUNTRY, dialPlaceholderSite, dialCountryPhrase, type DialCountry } from '@/lib/dialcountry'
import { SITE_DOMAINS } from '@/lib/sitedomains'
import { findLeadByPhone, leadForCaller } from '@/lib/inbound'
import { OUTBOUND_CALL_LEAD_MESSAGE } from '@/lib/quoteintake'
import { setAssignment } from '@/lib/assignment'
import { resolveLeadSite, guardLeadAccess } from '@/lib/leadrecord'

export const dynamic = 'force-dynamic'

// The dial pad's one job: turn a TYPED NUMBER into a lead to call.
//
// Every call in this product is placed against a lead id — that is what carries
// the recording, the timeline entry and the "who rang whom" of it. So a dial
// pad that could ring an arbitrary number would be the one call that leaves no
// trace, which is exactly the call you most want a record of.
//
// Instead the number is resolved first:
//   • a lead already holds it  → that lead, and the call joins its history
//   • nothing holds it         → a lead is created for it, assigned to the
//                                agent who dialled, and the call lands there
//
// Nothing about the Twilio path changes: the browser still sends only a lead
// id, and the server still looks the number up. The pad widens WHO can be
// called, never what an agent can read.
export async function POST(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!hasFeature(member.workspace, 'calls')) {
    return NextResponse.json({ error: 'Calling is not available on this dashboard.' }, { status: 403 })
  }

  const body = await req.json().catch(() => ({}))
  const typed = String(body?.phone ?? '').trim()
  // Packaging + ZeeDesk (ported from WizPack, 21 Dec 2026): the pad's country
  // (+1 / +44 / +61) is added to a number typed without a code, and the number
  // is normalised again here. A tab from before this change sends no country
  // and keeps the +1 default. Sports keeps the old reading exactly.
  const padKind = workspaceKind(member.workspace) === 'packaging'
  let number: string | null
  let dialCountry: DialCountry | null = null
  if (padKind) {
    const picked = isDialCountry(body?.country) ? body.country : DEFAULT_DIAL_COUNTRY
    const read = normaliseDialed(typed, picked)
    if (!read.ok) return NextResponse.json({ error: read.error }, { status: 400 })
    number = read.e164
    dialCountry = read.country
  } else {
    number = dialable(typed)
  }
  if (!number) {
    return NextResponse.json({ error: 'That does not look like a phone number.' }, { status: 400 })
  }

  const existing = await findLeadByPhone(number, member.workspace)
  if (existing) {
    // A number that belongs to a lead this member may not open is not theirs
    // to ring — and its name is not theirs to learn. The lead page's own rule
    // (guardLeadAccess: site, own-leads-only and, since 14 Dec 2026, whose lead
    // it is), not only the own-leads-only half of it.
    if (!(await guardLeadAccess(member, existing.sessionId)).ok) {
      return NextResponse.json({ error: 'This number belongs to a lead assigned to someone else. Ask your team lead to assign it to you.' }, { status: 403 })
    }
    return NextResponse.json({
      ok: true, created: false, ...(padKind ? { number } : {}),
      leadId: existing.sessionId, name: existing.name, siteId: existing.siteId,
    })
  }

  // Said plainly on the record, because a lead created this way asserts nothing
  // about where the number came from — the agent typed it, and only they know
  // whether it was a business card, a returned missed call or a referral.
  const made = await leadForCaller(
    number, member.workspace,
    // The opening comes from lib/quoteintake.ts, which reads it back to badge
    // the lead as a Call in the Overview; the two can only change together.
    `${OUTBOUND_CALL_LEAD_MESSAGE}${member.email} dialled this number from the dial pad. This record was created for the call — nothing is known about where the number came from.`,
    // A UK (or Australian) number goes on a site of that country as a labelled
    // placeholder, so the call rings out from a number of the customer's own
    // country (callerIdForSite). US numbers: unchanged.
    (() => {
      const placeholderSite = padKind
        ? dialPlaceholderSite(dialCountry, workspaceSites(member.workspace), SITE_DOMAINS, isRetiredLeadSite)
        : null
      return placeholderSite ? { outbound: { placeholderSite, countryName: dialCountryPhrase(dialCountry) } } : undefined
    })(),
  )
  if (!made) return NextResponse.json({ error: 'That number cannot be called.' }, { status: 400 })

  // Theirs, not the pool's: they are the one person who knows what this call is
  // about, and an unassigned record with a single outbound call on it tells the
  // next person nothing.
  await setAssignment(made.sessionId, made.siteId, member.email)

  const resolved = await resolveLeadSite(made.sessionId)
  return NextResponse.json({
    ok: true, created: true, ...(padKind ? { number } : {}),
    leadId: made.sessionId, name: '', siteId: resolved?.siteId ?? made.siteId,
  })
}
