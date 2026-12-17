import { NextRequest, NextResponse } from 'next/server'
import { getMember, memberSites } from '@/lib/auth'
import { hasFeature, workspaceKind } from '@/lib/workspaces'
import { loadPendingDrafts } from '@/lib/draftwait'
import { draftTaskStep } from '@/lib/draftwaitcore'
import { supabase } from '@/lib/supabase'
import { loadMemberTasks, groupTasks, applyFilters } from '@/lib/taskquery'
import { isTaskType, type TaskType } from '@/lib/tasks'
import { canSeeContacts, scrubText } from '@/lib/pii'

export const dynamic = 'force-dynamic'

// The global task queue behind /tasks.
//
// Site scope is applied inside loadMemberTasks(), in the query itself — a
// member physically cannot receive a task belonging to a site they are not
// assigned to, whatever they put in the filters. The `site` filter can only
// ever NARROW that set.
export async function GET(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!hasFeature(member.workspace, 'tasks')) {
    return NextResponse.json({ error: 'Tasks are not enabled for this workspace' }, { status: 403 })
  }

  const sp = req.nextUrl.searchParams
  const rawAssignee = sp.get('assignee') ?? 'me'
  const rawSite = sp.get('site') ?? ''
  const rawType = sp.get('type') ?? 'all'

  // 'me' is resolved here rather than sent by the client, so the default view
  // is always genuinely this member's queue.
  const assignee = rawAssignee === 'me' ? member.email : rawAssignee === 'all' ? '' : rawAssignee
  const type: TaskType | 'all' = isTaskType(rawType) ? rawType : 'all'

  const allowed = memberSites(member)
  // A site filter naming a site outside scope is ignored rather than honoured,
  // so it can never widen the result set.
  const siteId = rawSite && allowed.includes(rawSite) ? rawSite : ''

  const loaded = await loadMemberTasks(member)
  // Packaging and ZeeDesk: a bot draft unsent for 24h+ (lib/draftwait.ts) puts
  // its "Review and send" task in Overdue, in red, with how long it has
  // waited. Sports has no bot drafts and is not read at all.
  const pending = workspaceKind(member.workspace) === 'packaging'
    ? await loadPendingDrafts({ maxAgeMs: 180_000 }).catch(() => [])
    : []
  const waitBy = new Map<string, number>() // `${leadId}|${step}` → hours
  for (const d of pending) {
    if (d.stage === 0) continue
    const k = `${d.leadId}|${d.step}`
    waitBy.set(k, Math.max(waitBy.get(k) ?? 0, d.ageHours))
  }
  const all = waitBy.size === 0 ? loaded : loaded.map((t) => {
    const step = t.status === 'open' ? draftTaskStep(t.title, t.created_by) : null
    const h = step ? waitBy.get(`${t.leadId}|${step}`) : undefined
    return h !== undefined ? { ...t, draftWaitH: h, bucket: 'overdue' as const } : t
  })
  // The lead label falls back to the customer's EMAIL or PHONE when no name was
  // ever captured (lib/taskquery.ts), and titles are free text an agent may
  // have typed a number into — so for a contact-restricted member both are
  // scrubbed HERE, at the read edge, the same rule as every list in lib/pii.ts.
  // This shipped as a real leak: a sports agent's task list showed a customer's
  // gmail address as the lead name (2026-09-04).
  const scrubbed = canSeeContacts(member) ? all : all.map((t) => ({
    ...t,
    title: scrubText(t.title) ?? '',
    leadName: scrubText(t.leadName) ?? 'Lead',
  }))
  const filtered = applyFilters(scrubbed, { assignee, siteId, type })

  // Filter options come from the tasks the member can actually see, so the
  // dropdowns never advertise a site or colleague outside their scope.
  const sites = Array.from(new Set(all.map((t) => t.siteId)))
    .map((id) => ({ siteId: id, name: all.find((t) => t.siteId === id)?.siteName ?? id }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const assignees = Array.from(new Set(all.map((t) => t.assignee).filter(Boolean))).sort()

  return NextResponse.json({
    groups: groupTasks(filtered),
    total: filtered.length,
    me: member.email,
    filters: { assignee: rawAssignee, site: siteId, type },
    options: { sites, assignees, members: await assignableMembers(member, allowed) },
  })
}

// Everyone in the workspace who can see at least one of this member's sites —
// the set a task may be reassigned to from the global view.
async function assignableMembers(
  member: { workspace: string; email: string },
  allowed: string[],
): Promise<string[]> {
  const { data } = await supabase
    .from('members')
    .select('email, role, assigned_sites')
    .eq('workspace', member.workspace)
  const out = new Set<string>([member.email])
  for (const m of data ?? []) {
    // An empty site list means the WHOLE workspace (memberSites, lib/auth.ts) —
    // the same rule the owner route got wrong. Read as "no sites", it left every
    // packaging agent off the reassign list.
    const sites: string[] = m.assigned_sites ?? []
    if (m.role === 'admin' || sites.length === 0 || sites.some((s) => allowed.includes(s))) {
      out.add(m.email)
    }
  }
  return Array.from(out).sort()
}
