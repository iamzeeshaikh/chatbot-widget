import { NextRequest, NextResponse } from 'next/server'
import { JOBS_ONLY_UIDS } from './lib/jobsonly'

// The member id inside the session cookie, read WITHOUT verifying it. That is
// enough for a redirect and nothing more: the real refusal for a jobs-only
// account happens server-side in getMember (lib/auth.ts).
function cookieUid(value: string): string {
  try {
    const part = value.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')
    const o = JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4)))
    return o?.t === 'm' && typeof o.uid === 'string' ? o.uid : ''
  } catch { return '' }
}

function uiWorkspace(value: string | undefined): string {
  if (!value) return ''
  try { return String(JSON.parse(atob(decodeURIComponent(value)))?.workspace ?? '') } catch { return '' }
}

// The other team's page for a screen ZeeDesk has too, and the ZeeDesk screen it
// lands on. WhatsApp lives inside ZeeDesk's Inbox.
const ZD_SCREENS: Record<string, string> = { '/pipeline': 'pipeline', '/tasks': 'tasks', '/inbox': 'inbox', '/whatsapp': 'inbox', '/reports': 'reports', '/sales': 'sales', '/members': 'team', '/lost': 'lost', '/followups': 'followups', '/bot-lessons': 'lessons', '/opportunities': 'opportunities', '/jobs': 'jobs', '/costing': 'costing', '/calls': 'calls', '/nothing-hidden': 'nothinghidden' }

// Pages matched below ONLY so a ZeeDesk member can be turned away from them.
// For everybody else they are untouched by this file, exactly as they were
// before they joined the matcher: no sign-in bounce, no jobs-only redirect.
const ZD_ONLY_GUARD = new Set(['/lost', '/followups', '/costing', '/bot-lessons', '/install'])

export function middleware(req: NextRequest) {
  const zeedesk = uiWorkspace(req.cookies.get('zee-auth')?.value) === 'zeedesk'
  if (ZD_ONLY_GUARD.has(req.nextUrl.pathname)) {
    if (!zeedesk) return NextResponse.next()
    // The install page is public, so it is answered before the sign-in check:
    // ZeeDesk has its own (next.config.ts does the same by host name).
    if (req.nextUrl.pathname === '/install') return NextResponse.rewrite(new URL('/zd-install', req.url))
  }
  const session = req.cookies.get('zee-session')
  if (!session) {
    return NextResponse.redirect(new URL('/login', req.url))
  }
  // The designer/estimator's account lives on /jobs (lib/jobsonly.ts).
  if (JOBS_ONLY_UIDS.includes(cookieUid(session.value)) && !req.nextUrl.pathname.startsWith('/jobs')) {
    return NextResponse.redirect(new URL('/jobs', req.url))
  }
  // A ZeeDesk member gets that team's own interface (app/zd) at the root. The
  // readable cookie only picks which UI to serve; every API still decides
  // access from the signed session. Anything unreadable falls through to the
  // normal dashboard, so this can never lock anybody out.
  if (zeedesk) {
    const path = req.nextUrl.pathname
    // The lead-count screen is the other team's billing tab.
    if (path === '/' && req.nextUrl.searchParams.get('tab') === 'billing') return NextResponse.redirect(new URL('/#leadcount', req.url))
    if (path === '/') return NextResponse.rewrite(new URL('/zd', req.url))
    // Links into the other team's screens land on ZeeDesk's own. A lead's
    // sub-pages (/leads/<id>/quote, /leads/<id>/invoice) open that lead's
    // record, where ZeeDesk keeps its invoices.
    const lead = path.match(/^\/leads\/([^/]+)(?:\/.*)?$/)
    if (lead) return NextResponse.redirect(new URL(`/#lead/${lead[1]}`, req.url))
    // One job has its own address on both sides.
    const job = path.match(/^\/jobs\/([^/]+)$/)
    if (job) return NextResponse.redirect(new URL(`/#job/${job[1]}`, req.url))
    const screen = ZD_SCREENS[path]
    // /whatsapp is the other team's WhatsApp-only window; ZeeDesk's inbox opens
    // on its WhatsApp channel for the same address (app/zd/screens/Inbox.tsx).
    if (screen) return NextResponse.redirect(new URL(path === '/whatsapp' ? `/?channel=whatsapp#${screen}` : `/#${screen}`, req.url))
    // Every other path in the matcher is a page of the other team's interface
    // with no ZeeDesk counterpart (jobs, growth, opportunities, follow-ups,
    // costing, bot lessons). The matcher lists pages only, never an API route
    // or a file, so nothing ZeeDesk's own screens fetch or open passes here.
    return NextResponse.redirect(new URL('/', req.url))
  }
  return NextResponse.next()
}

export const config = {
  // Protect the dashboard root, member management, the CRM lead records and the
  // task queue. This only bounces signed-out browsers to /login — per-site
  // access for a signed-in member is enforced server-side in /api/leads/[id]
  // and /api/tasks.
  //
  // The second row is there for the ZeeDesk redirect alone (ZD_ONLY_GUARD):
  // every page under app/ that belongs to the other team's interface has to be
  // listed, or a ZeeDesk member who types its address is shown it. A new page
  // of that interface goes in this list too. /login, /zd and /zd-install stay
  // out: ZeeDesk uses them.
  matcher: [
    '/', '/members', '/leads/:path*', '/tasks', '/pipeline', '/reports', '/jobs', '/jobs/:path*', '/inbox', '/whatsapp', '/sales', '/growth', '/opportunities', '/calls',
    '/lost', '/followups', '/costing', '/bot-lessons', '/install', '/nothing-hidden',
  ],
}
