import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { loadNotifications, writeReadMark, notifyApplies } from '@/lib/notify'
import { markAllRead, markOneRead, isRead, unreadCount } from '@/lib/notifycore'

export const dynamic = 'force-dynamic'

// The signed-in member's own alerts for the bell in the top bar
// (lib/notifycore.ts). Only ever their own rows: the session read is built
// from the member the cookie names, never from anything the browser sends.
// Packaging + ZeeDesk only.
//
//   GET                      the list
//   POST { read: "<id>" }    one alert opened
//   POST { all: true }       mark all as read
export async function GET(req: NextRequest) {
  const m = await getMember(req)
  if (!m) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!notifyApplies(m.workspace)) return NextResponse.json({ error: 'Not available for this workspace' }, { status: 403 })
  try {
    const { items } = await loadNotifications(m)
    return NextResponse.json({ ok: true, items, unread: unreadCount(items) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    console.error('[notify] list failed:', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'Your notifications could not be loaded. Try again.' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const m = await getMember(req)
  if (!m) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!notifyApplies(m.workspace)) return NextResponse.json({ error: 'Not available for this workspace' }, { status: 403 })
  const body = await req.json().catch(() => ({})) as { read?: unknown; all?: unknown }
  const one = typeof body.read === 'string' ? body.read.trim().slice(0, 200) : ''
  if (!one && body.all !== true) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  try {
    const now = new Date()
    const { items, mark } = await loadNotifications(m, now.getTime())
    const next = body.all === true ? markAllRead(now.toISOString()) : markOneRead(mark, one)
    if (next !== mark) {
      const err = await writeReadMark(m, next)
      if (err) return NextResponse.json({ error: 'That did not save. Try again.' }, { status: 500 })
    }
    const out = items.map((it) => ({ ...it, read: it.read || isRead(next, it) }))
    return NextResponse.json({ ok: true, items: out, unread: unreadCount(out), mark: next })
  } catch (e) {
    console.error('[notify] mark read failed:', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'That did not save. Try again.' }, { status: 500 })
  }
}
