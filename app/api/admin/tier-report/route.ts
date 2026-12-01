import { NextRequest, NextResponse } from 'next/server'
import { getMember, memberSites } from '@/lib/auth'
import { hasFeature } from '@/lib/workspaces'
import { supabase } from '@/lib/supabase'
import { pktMonthOf } from '@/lib/datetime'
import { buildTierReport } from '@/lib/tierreport'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Month-end Lead quality report (lib/tierreport.ts). Packaging admins only —
// the same gate as the rest of /reports, which shows other agents' numbers.
// ?month=YYYY-MM (Karachi); defaults to the current month.
export async function GET(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!hasFeature(member.workspace, 'leadtier')) return NextResponse.json({ error: 'Not available for this workspace' }, { status: 403 })
  if (member.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 })

  const m = (req.nextUrl.searchParams.get('month') ?? '').match(/^(\d{4})-(\d{2})$/)
  const now = pktMonthOf()
  const year = m ? Number(m[1]) : now.year
  const month = m ? Number(m[2]) : now.month
  if (month < 1 || month > 12) return NextResponse.json({ error: 'bad month' }, { status: 400 })

  const sites = memberSites(member)
  const { data: siteRows } = await supabase.from('sites').select('site_id, name').in('site_id', sites)
  const names: Record<string, string> = {}
  for (const s of siteRows ?? []) names[s.site_id] = s.name
  try {
    return NextResponse.json(await buildTierReport(sites, year, month, names))
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'report failed' }, { status: 500 })
  }
}
