import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { siteWorkspace, isWidgetBlocked, workspaceKind } from '@/lib/workspaces'
import { greetingFollowUps, GREETING_DELAYS_MS } from '@/lib/greetings'
import { isBotOffBySchedule } from '@/lib/botschedule'
import { resolveCountryCode } from '@/lib/geo'
import { isBotEnabled } from '@/lib/botflag'
import { getBlockedIps, requestIp } from '@/lib/blocklist'
import { trustpilotUrlForSite } from '@/lib/trustpilot'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders })
}

export async function GET(req: NextRequest) {
  const siteId = req.nextUrl.searchParams.get('siteId')

  if (!siteId) {
    return NextResponse.json({ error: 'siteId required' }, { status: 400, headers: corsHeaders })
  }

  const { data, error } = await supabase
    .from('sites')
    .select('site_id, name, bot_name, primary_color')
    .eq('site_id', siteId)
    .single()

  if (error || !data) {
    // Unregistered site: tell the widget to render nothing at all. The widget's
    // fetch fallback builds itself with default branding on any error, so a
    // plain 404 here does NOT stop it — `blocked: true` is the one response it
    // honours by bailing before any UI exists. Deleting a site's row is
    // therefore the server-side kill switch for stray installs (pages whose
    // hosting we can't edit, e.g. WordPress footers).
    return NextResponse.json({ blocked: true }, { headers: corsHeaders })
  }

  // Geo-gate: hide the widget for blocked South Asian countries. Packaging and
  // sports both, since 2026-08-29 — the workspace check lives in
  // isWidgetBlocked, so this stays one rule in one place. The country comes
  // from the Vercel edge header (reliable), falling back to ipapi in local dev.
  //
  // `preview=1` (set by ?zeechat=preview in the widget) skips the geo-check so
  // the site owners, who sit inside the blocked region, can see their own
  // widget. It deliberately does NOT skip the admin IP blocklist below — a
  // blocked visitor stays blocked whatever query string they pass.
  const preview = req.nextUrl.searchParams.get('preview') === '1'
  let blocked = false
  if (!preview) {
    const code = await resolveCountryCode(req.headers)
    blocked = isWidgetBlocked(siteId, code)
  }
  // Admin IP blocklist: a blocked visitor never even sees the widget.
  if (!blocked) {
    const ip = requestIp(req.headers)
    // Only this site's own workspace can have blocked the visitor.
    const ws = siteWorkspace(siteId)
    if (ip && ws && (await getBlockedIps(ws)).has(ip)) blocked = true
  }

  // ── Per-site widget behaviour ──────────────────────────────────────────────
  // widget.js is ONE file served to every site, so anything that differs per
  // site has to arrive here rather than being branched inside the script.
  //
  // Sports is bot-first and has no human agents, so it asks for contact details
  // as soon as the visitor has said one thing, instead of waiting out the
  // 30-second "nobody is there" silence that only makes sense when a human
  // might still pick up. `activeConvoMs: 0` is required with it — the bot's own
  // reply counts as an agent reply, and the default would defer the form for a
  // minute every time the bot answered.
  //
  // `size: 'large'` is a sports-only presentation change; packaging keeps the
  // dimensions its Core Web Vitals work was tuned against.
  const ws = siteWorkspace(siteId)
  const widget = ws === 'sports'
    // 2s, not instant: the widget re-arms this timer when the bot's reply
    // finishes streaming (maybeShowLeadForm at the end of the stream), so a
    // prompt bot answers first and the form lands just after it. Any lower and
    // a slow LLM turn lets the form beat its own answer onto the screen.
    ? { size: 'large', leadMessage: true, leadPrompt: { idleMs: 2000, minMessages: 1, activeConvoMs: 0 } }
    // autoOpen desktop-only (owner, 25 Nov 2026: "auto pop up ana chahie").
    // On 5 Nov it was switched off everywhere because on a phone the panel is
    // fullscreen, and a panel that opens itself a few seconds into the page is
    // the intrusive interstitial Google penalises. That reason still holds on
    // phones, so `autoOpenMobile: false` keeps the phone bubble tap-to-open;
    // desktop (and ZeeDesk sites, which share this branch) auto-opens again.
    // Sports keeps its own behaviour (no flags = opens everywhere, as before).
    : { size: 'default', autoOpen: true, autoOpenMobile: false }

  // bot_enabled lets the widget swap the bot-persona greeting for a neutral
  // "our team" one where the bot is off (lib/botflag.ts — per workspace now).
  // The weekend schedule counts as off: outside its window no bot answers, so
  // greeting a Tuesday visitor as the bot would promise a reply that no code
  // path can send. This is the greeting's view of "on", not the flag's.
  const botOn = isBotEnabled(siteId) && !isBotOffBySchedule(siteId)
  // The opening sequence (lib/greetings.ts): packaging + ZeeDesk only, and only
  // while the assistant is on (an off assistant cannot answer a reply to it).
  // Sports gets no new keys at all, so its widget behaves exactly as before.
  const greet = botOn && ws && workspaceKind(ws) === 'packaging'
    ? { greetSeq: true, greetings: greetingFollowUps(siteId, data.name), greetingDelays: GREETING_DELAYS_MS }
    : {}
  // The end-of-chat Trustpilot line (lib/trustpilot.ts): only sites with a
  // CLAIMED profile get the key at all, sports included; every other site's
  // response is exactly as before, and its widget shows nothing.
  const tp = trustpilotUrlForSite(siteId)
  return NextResponse.json({ ...data, blocked, bot_enabled: botOn, widget, ...greet, ...(tp ? { trustpilot_url: tp } : {}) }, { headers: corsHeaders })
}
