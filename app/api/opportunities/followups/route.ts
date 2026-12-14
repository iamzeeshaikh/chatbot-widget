import { NextRequest, NextResponse } from 'next/server'
import { getMember, memberSites } from '@/lib/auth'
import { isOwnLeadsOnly, ownLeadsRefusal } from '@/lib/ownleads'
import { hasFeature } from '@/lib/workspaces'
import { loadFollowUpStats, type FollowUpScope } from '@/lib/followupstats'
import { canSeeContacts } from '@/lib/pii'

export const dynamic = 'force-dynamic'

// Follow-up results on the Opportunities page (lib/followupstats.ts). Everyone
// in the workspace sees them, like the rest of that page, and only their own
// workspace's: the loader is told whose follow-ups to read.
export async function GET(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  // Own-leads-only (lib/ownleads.ts): this screen is about everybody's leads.
  if (isOwnLeadsOnly(member)) return ownLeadsRefusal()
  if (!hasFeature(member.workspace, 'opportunities')) return NextResponse.json({ error: 'Not enabled for this workspace' }, { status: 403 })
  const days = Math.min(90, Math.max(7, Number(req.nextUrl.searchParams.get('days')) || 30))
  // The Model Town team keeps exactly what it had: its whole workspace, as
  // written. Any other workspace is held to the member's own sites, and a
  // member who may not see customer contacts gets them taken out.
  // (A packaging member who may not see contacts still gets them taken out —
  // the replies list is the customer's own words and falls back to their
  // address, 14 Dec 2026. Everyone else on that team is served as before.)
  const scope: FollowUpScope = member.workspace === 'packaging'
    ? { workspace: 'packaging', ...(canSeeContacts(member) ? {} : { hideContacts: true }) }
    : { workspace: member.workspace, sites: memberSites(member), hideContacts: !canSeeContacts(member) }
  try {
    return NextResponse.json(await loadFollowUpStats(days, scope), { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (e) {
    console.error('[followups] failed:', e)
    return NextResponse.json({ error: 'Could not load follow-up results' }, { status: 500 })
  }
}
