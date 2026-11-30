import { NextRequest, NextResponse } from 'next/server'
import { guardLeadAccess, writeControlRow } from '@/lib/leadrecord'
import { getMember, type Member } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { CRM_WA_BOT_OFF_ROLE } from '@/lib/crm'
import { readBotConfig } from '@/lib/wabotsweep'

export const dynamic = 'force-dynamic'

// The per-lead "Bot off" switch for the WhatsApp assistant. GET → { off,
// workspaceOn }; POST { off: boolean } appends a row (newest wins, the history
// stays as the audit trail).
//
// Packaging carries 'wabot'. ZeeDesk does not (that flag also opens the
// workspace switch and the run routes), but its assistant answers its leads
// all the same (lib/wabotsweep.ts), so its team gets THIS control only, gated
// on the WhatsApp feature it already has.
const gateFor = (member: Member | null) => (member?.workspace === 'zeedesk' ? 'whatsapp' as const : 'wabot' as const)
const envOff = (key: string) => String(process.env[key] ?? '').toLowerCase() === 'off'

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const member = await getMember(req)
  const access = await guardLeadAccess(member, id, gateFor(member))
  if (!access.ok) return NextResponse.json({ error: 'Not allowed' }, { status: access.status })
  const [{ data }, cfg] = await Promise.all([
    supabase.from('chat_logs').select('message').eq('session_id', id).eq('role', CRM_WA_BOT_OFF_ROLE)
      .order('created_at', { ascending: false }).limit(1),
    readBotConfig(),
  ])
  let off = false
  try { off = JSON.parse(data?.[0]?.message ?? '{}')?.off === true } catch { /* default on */ }
  // ZeeDesk's assistant is not tied to packaging's dashboard switch: it runs
  // unless WA_BOT or ZEEDESK_WA_BOT is 'off', the same test the sweep makes.
  const workspaceOn = access.member.workspace === 'zeedesk' ? !envOff('WA_BOT') && !envOff('ZEEDESK_WA_BOT') : cfg.enabled
  return NextResponse.json({ off, workspaceOn, delayMin: cfg.delayMin })
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const member = await getMember(req)
  const access = await guardLeadAccess(member, id, gateFor(member))
  if (!access.ok) return NextResponse.json({ error: 'Not allowed' }, { status: access.status })
  const b =await req.json().catch(() => ({}))
  if (typeof b.off !== 'boolean') return NextResponse.json({ error: 'off must be true or false' }, { status: 400 })
  const { error } = await writeControlRow({
    sessionId: id, siteId: access.siteId, role: CRM_WA_BOT_OFF_ROLE,
    message: JSON.stringify({ off: b.off, by: access.member.email, at: new Date().toISOString() }),
  })
  if (error) return NextResponse.json({ error }, { status: 500 })
  return NextResponse.json({ ok: true, off: b.off })
}
