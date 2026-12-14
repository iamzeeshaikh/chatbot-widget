import { NextRequest, NextResponse } from 'next/server'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { getMember } from '@/lib/auth'
import { safeEqual } from '@/lib/safeequal'

export const dynamic = 'force-dynamic'

// The intake engine, served to the Gmail Apps Script LOADER
// (scripts/quote-intake-loader.gs). The owner pastes the loader ONCE; every
// run fetches the current engine from here, so a change to
// scripts/quote-intake-apps-script.gs ships with a normal deploy and nobody
// pastes anything again (owner, 2026-10-23: "rozana update karwate ho, aik hi
// dafa karlo"). Same secret as /api/quote-intake: the code is only handed to
// the script that already holds it.
export async function GET(req: NextRequest) {
  const secret = req.headers.get('x-quote-secret')
  const ok = !!secret && safeEqual(secret, process.env.QUOTE_INTAKE_SECRET)
  // A signed-in admin may read it too, to check what the loader will run.
  if (!ok) { const m = await getMember(req); if (m?.role !== 'admin') return new NextResponse('Unauthorized', { status: 401 }) }
  // ?set=sports serves the sports engine to the sports mailbox's loader
  // (scripts/sports-quote-intake-loader.gs). Sports was still a hand-pasted
  // script until 2026-11-17, and its copy had fallen eight sites behind.
  const file = req.nextUrl.searchParams.get('set') === 'sports'
    ? 'sports-quote-intake-apps-script.gs'
    : 'quote-intake-apps-script.gs'
  const src = readFileSync(path.join(process.cwd(), 'scripts', file), 'utf8')
  // The request log shows the path but not the query, so there was no way to
  // tell whether the sports mailbox really runs its loader (30 Nov 2026). One
  // line per fetch: which engine, which version, and who asked.
  console.log(`[intake-script] served ${file} ${src.match(/var SCRIPT_VERSION = '([^']+)'/)?.[1] ?? '?'} to ${ok ? 'a loader' : 'an admin'}`)
  return new NextResponse(src, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
}
