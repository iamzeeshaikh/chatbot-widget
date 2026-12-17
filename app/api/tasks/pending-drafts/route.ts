import { NextRequest, NextResponse } from 'next/server'
import { getMember, memberSites } from '@/lib/auth'
import { hasFeature, workspaceKind } from '@/lib/workspaces'
import { canSeeAllLeads } from '@/lib/teamlead'
import { canSeeContacts, scrubText } from '@/lib/pii'
import { loadPendingDrafts } from '@/lib/draftwait'

export const dynamic = 'force-dynamic'

// Bot drafts nobody has sent yet (ported from WizPack; owner 16 Dec 2026:
// "the team lead must see it as pending"). Packaging and ZeeDesk only.
// Admins and team leads see every pending draft of their own desk's sites,
// unowned leads included; anyone else sees drafts on leads they own.
export async function GET(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!hasFeature(member.workspace, 'tasks') || workspaceKind(member.workspace) !== 'packaging') {
    return NextResponse.json({ error: 'Not available for this workspace' }, { status: 403 })
  }
  const all = await canSeeAllLeads(member)
  const me = member.email.trim().toLowerCase()
  const sites = new Set(memberSites(member))
  const list = await loadPendingDrafts({ maxAgeMs: 180_000 })
  const mine = list.filter((d) => sites.has(d.siteId) && (all || d.owner === me))
  const rows = canSeeContacts(member) ? mine : mine.map((d) => ({ ...d, leadName: scrubText(d.leadName) ?? 'Lead' }))
  return NextResponse.json({ rows, overdue: rows.filter((d) => d.stage > 0).length, scope: all ? 'all' : 'own' })
}
