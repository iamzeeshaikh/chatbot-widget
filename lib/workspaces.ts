// The separate dashboards ("workspaces"). Every member belongs to exactly one
// workspace and can never see another. Site groupings mirror the original
// hardcoded dashboard split.
//
// 'zeedesk' (2026-11-17) is a SECOND packaging sales team: the owner's DHA
// office, with its own sites, agents, mailboxes and phone numbers, and no view
// of the Model Town team's ('packaging') customers or the other way round. It
// sells the same products the same way, so it carries every packaging feature —
// ask workspaceKind() when the question is "does this behave like packaging?"
// and compare the workspace itself only when the question is "whose data?".
export type Workspace = 'sports' | 'packaging' | 'zeedesk'

/** How a workspace sells: which features, wording and flows apply to it. */
export type WorkspaceKind = 'sports' | 'packaging'
export const WORKSPACE_KIND: Record<Workspace, WorkspaceKind> = {
  sports: 'sports',
  packaging: 'packaging',
  zeedesk: 'packaging',
}
export function workspaceKind(ws: Workspace): WorkspaceKind {
  return WORKSPACE_KIND[ws]
}
export const WORKSPACES: readonly Workspace[] = ['sports', 'packaging', 'zeedesk']
export function isWorkspace(v: unknown): v is Workspace {
  return typeof v === 'string' && (WORKSPACES as readonly string[]).includes(v)
}

// Active packaging-workspace sites. The other site configs (zeepack,
// burgersleeves, leadgen) still exist in the Supabase sites table — they're
// just removed from this grouping so they don't show in the packaging
// dashboard. Re-add their ids here to bring them back.
//
// zeecustomboxes is QUOTE-TRACKING ONLY: no widget.js is installed there (chat
// is off, no footer edits were made) — it's registered purely so its
// /api/quote-intake leads (see lib/quoteintake.ts) have a home in the Billing
// tab for month-end payout reconciliation with the buying partner.
export const PACKAGING_SITES = [
  'shopcardboardboxes', 'thetubepackaging', 'kraftboxpack', 'thecandlepackaging', 'theburgerboxes', 'smallfoodboxes', 'zeecustomboxes', 'thepapercups',
  // 2026-07 roster. thepapercups (above) also gets the widget now, so it is no
  // longer quote-tracking-only. Note `theburgersleeves` (theburgersleeves.com)
  // is a NEW site — distinct from the retired `burgersleeves` (burgersleeves.com.au),
  // whose old chat history stays parked under its own id and out of this list.
  'thewaxpapers', 'thecustomstickers', 'zeepack', 'thecerealboxes', 'hotdogtrays',
  'theburgersleeves', 'thecandlesleeves', 'cardboardcups', 'thecoffeesleeves',
  'shopbubblemailers', 'insertshub', 'thediecutstickers', 'customperfumeboxes',
  'shopdisplayboxes', 'peptidesboxes',
  // 2026-08-04: lipboxes.com got the widget.
  'lipboxes',
  // 2026-08-16: thepolymailers.com got the widget.
  'thepolymailers',
  // 2026-08-20: theretailpackaging.com got the widget.
  'theretailpackaging',
  // 2026-08-29: thefoodtrays.com got the widget.
  'thefoodtrays',
  // 2026-09-20: thepillowboxes.com is quote-tracking only for now — its
  // designer form mails this inbox, but it was in no list at all, so its very
  // first lead (Rachael Strattard, 20 Sep) resolved to no site and was skipped.
  'thepillowboxes',
  // 2026-10-12: thecustomfolders.com got the widget.
  'thecustomfolders',
  // 2026-10-18: three new packaging sites.
  'thehangtags',
  'thecookiebags',
  'shopmailerboxes',
  // 2026-10-19: two UK packaging sites.
  'ordercardboardboxes',
  'thepapercupsuk',
  // 2026-10-22: paper bags (US) and food packaging (UK).
  'paperbagsupply',
  'thefoodpackaginguk',
  // 2026-10-22: cosmetic packaging (UK) and mylar bags (UK).
  'thecosmeticpackaginguk',
  'shopmylarbagsuk',
  // 2026-10-23: rigid boxes (UK).
  'shoprigidboxesuk',
  // 2026-10-23: tuck boxes (UK).
  'tuckboxesuk',
  // 2026-10-26: kraft boxes (UK).
  'thekraftboxesuk',
  // 2026-10-29: packmio.com (owner: Gmail label PM).
  'packmio',
  // 2026-10-29: deli paper + greaseproof paper (US).
  'delipapers', 'theparchmentpaper', 'shopbutcherpaper',
  'thegreaseproofpaper', 'thegreaseproofpaperuk', 'themailerboxesuk', 'thegiftboxesuk',
  // 2026-11-01: chocolate boxes (UK).
  'thechocolateboxesuk',
  // 2026-11-01: custom labels and stickers (UK).
  'thecustomlabelsuk',
  // 2026-11-02: ordercardboardboxes.com, the US twin of ordercardboardboxes.co.uk.
  'ordercardboardboxesus',
  // 2026-11-02: soap boxes, sleeves and wraps (UK).
  'thesoapboxesuk',
  // 2026-11-02: plain and printed cardboard boxes (UK).
  'buycardboardboxesuk',
  // 2026-11-02: counter display boxes, shelf ready packaging and display units (UK).
  'thedisplayboxesuk',
  // 2026-11-02: custom printed boxes catalogue (UK).
  'shopcustomboxesuk',
  // 2026-11-30: thepizzaboxes.co.uk went live around 9 Nov without ever being
  // registered, so its chat drew nothing for three weeks (found by chat-watch).
  'thepizzaboxesuk',
  // 2026-12-01: six new US packaging sites (ZeeOps).
  'themailingboxes', 'thesubscriptionboxes', 'shopcbdboxes',
  'californiacustomboxes', 'texascustomboxes', 'floridacustomboxes',
]
// zeesportswear (2026-09-08) is the parent brand rather than a sixth sport: one
// site for ZEE Sports Wear itself, linking down to the five specialist sites.
// Its quote form mails the same inbox as the rest of sports, so its leads belong
// in the same workspace and the same counts.
export const SPORTS_SITES = ['texasfootball', 'volleyballuniforms', 'californiasoccer', 'floridabasketball', 'baseballjerseys', 'zeesportswear', 'californiabaseball', 'californiabasketball', 'thefootballuniforms', 'thehockeyuniforms', 'thebasketballuniforms', 'californiahockey', 'therugbyuniforms']

// Sites whose leads are counted (auto lead detection + the Billing tab and the
// Overview tiles, which are computed from the same lead_capture dataset).
// Data-driven: add a site_id here to start tracking it — no other code changes.
// 2026-08-17: sports sites added — the widget lead form was writing `leads`
// rows for them, but with no lead_capture control row the Overview tiles read
// 0 while Recent Leads showed the leads, and no session link could be
// resolved. Sports leads stay out of packaging billing automatically: the
// billing endpoint is scoped to the member's workspace sites.


// Declared lazily because the ZeeDesk roster is defined further down this file.
export const LEAD_TRACKED_SITES: string[] = [...PACKAGING_SITES, ...SPORTS_SITES]

export function isLeadTracked(siteId: string): boolean {
  return LEAD_TRACKED_SITES.includes(siteId)
}

// Sites we no longer source NEW leads for (2026-08-06: both partnerships ended).
// They stay in PACKAGING_SITES and LEAD_TRACKED_SITES on purpose — every
// existing lead, conversation and Billing row must remain visible. Only new
// intake is refused, at every write path: /api/quote-intake (Gmail quote
// forms), /api/lead (widget form), the chat bot's lead extraction, and manual
// mark-as-lead. Remove a site from this set to resume intake.
export const RETIRED_LEAD_SITES = new Set(['thetubepackaging', 'zeecustomboxes'])

export function isRetiredLeadSite(siteId: string): boolean {
  return RETIRED_LEAD_SITES.has(siteId)
}

// The ZeeDesk team's sites (owner's DHA office). Empty until its first sites
// launch; a site listed here must appear in no other roster.
export const ZEEDESK_SITES: string[] = [
  // 2026-11-19: the first sixteen sites of the DHA team's own set.
  'thelashboxes', 'lashboxesuk', 'creamboxes', 'thepeptidesboxes',
  'thewhiteboxes', 'thewhiteboxesuk', 'thepetpackaging',
  'thesandwichboxes', 'sandwichpackaginguk',
  'shopcorrugatedboxes', 'thecorrugatedboxesuk',
  'shopfoldingcartons', 'thefoldingboxesuk',
  'thekraftenvelopes', 'brownenvelopesuk', 'thebottleneckers',
  // 2026-11-27: tin boxes pair (thetinboxes.com + thetinboxes.co.uk).
  'thetinboxes', 'thetinboxesuk',
  // 2026-12-01: CBD packaging (ZeeDesk).
  'thecbdpackaging',
  // 2026-12-10: shopcustompackaging.co.uk, a general UK custom packaging shop.
  'shopcustompackaginguk',
]
LEAD_TRACKED_SITES.push(...ZEEDESK_SITES)

// A Record, not a ternary: with `ws === 'sports' ? … : PACKAGING_SITES` any
// workspace added later silently received the Model Town team's sites.
const SITES_BY_WORKSPACE: Record<Workspace, string[]> = {
  sports: SPORTS_SITES,
  packaging: PACKAGING_SITES,
  zeedesk: ZEEDESK_SITES,
}
export function workspaceSites(ws: Workspace): string[] {
  return SITES_BY_WORKSPACE[ws] ?? []
}

// ── Per-workspace feature gate ───────────────────────────────────────────────
// Everything built for the packaging CRM used to reach the sports dashboard for
// free. The UI has no workspace branching beyond a title, a favicon and an
// accent colour, so sports inherited Pipeline, Tasks, Reports, Gmail and
// reminders on the day each shipped — every one of them empty, none of them
// designed or tested against it.
//
// This list is the single place that decides. A feature a workspace does not
// carry is hidden in its nav AND refused by its API routes: the UI is never the
// only gate, exactly as CLAUDE.md §3 requires.
//
// Packaging carries everything, so this changes nothing that works today. The
// point is the DEFAULT for what comes next: a new feature reaches sports only
// when someone adds it here deliberately.
// `records` is the /leads/[id] page — stage, deal value, notes, owner, custom
// fields. It is the CRM itself, not a detail of it: gating pipeline and tasks
// while leaving this open let the sports dashboard open a lead and change its
// deal stage, which is exactly what "no CRM for sports" was meant to prevent.
// `chatpdf` is the PDF variant of the conversation download. Requested for the
// sports workspace only — packaging keeps its original single-file HTML
// download, and the route falls back to HTML for any workspace without this.
// `contactprivacy` is the odd one out: it does not ADD a surface, it withholds
// one. Where it is on, a standard (non-admin) member never sees a customer's
// email address or phone number anywhere — they work the lead by name and the
// CRM addresses their emails for them (lib/pii.ts).
//
// SPORTS ONLY, and that is the point of putting it here rather than keying it
// off the role alone. Packaging's human agents must go on seeing everything:
// they are the ones who phone the customer back. The rule used to be "any
// standard member", which hid nothing today only because every packaging member
// happens to be an admin — the day one was added as standard, their contacts
// would have vanished with no decision behind it.
// 'telephony' — WhatsApp, phone calls and the in-browser softphone.
// 'whatsapp'  — WhatsApp alone (2026-11-19): every workspace with 'telephony'
//               has it too; ZeeDesk has it on its own Meta line.
// 'calls'     — phone calls and the softphone alone (2026-11-25): every
//               workspace with 'telephony' has it; ZeeDesk has it WITHOUT
//               'telephony', whose other half is Twilio WhatsApp, which
//               ZeeDesk does not use. The call routes gate on this one.
//
// Both workspaces have it as of 2026-09-01, but they do NOT share a line. One
// Twilio account, two numbers: sports answers on its own, packaging on its own
// (+1 503 461 4788, bought for this), and lib/twilio.ts will not hand either
// workspace the other's — twilioConfig() takes a workspace and fails closed.
//
// It was sports-only before that for a plumbing reason worth remembering: the
// buttons used to be gated on 'records', which packaging also has, so a
// packaging agent pressing WhatsApp would have messaged their customer FROM the
// sports number and the reply would have landed on a sports lead.
// 'quotebot' (2026-10-13) — the bot that answers a new quote by email as the
// lead's agent, asking for what is missing or saying the price is on its way
// (lib/quotebot.ts). PACKAGING ONLY: it asks for a box size and style, which
// is not how a jersey order is specified.
// 'jobs' (2026-10-13) — estimates, designs and production handed from a CSR
// to the estimator/designer, with statuses and messages (lib/jobs.ts).
// Packaging only: it is the packaging team's estimator and designer.
// 'lost' (2026-11-10) — the Lost page (/lost, /api/lost): Lost leads listed
// newest-lost first so somebody can win them back (lib/lost.ts), and the
// reason every move to Lost must carry (lib/lostwrite.ts). Both packaging teams
// (ZeeDesk since 2026-11-30): the loader and the three /api/lost routes scope
// themselves to the member's own sites. The Monday digest
// (lib/lostweeklysweep.ts) is NOT part of the flag: it reads as the Model Town
// admin and stays that team's alone.
// 'opportunities' (2026-10-21) — which deals can close, read off what the
// customer and the agent wrote (lib/opportunities.ts). Packaging only: the
// owner asked for it for the Model Town sales team.
// 'trafficdetail' (2026-10-21) — clicking a site in the Overview's "Traffic by
// site" modal breaks that site's visits down by country, source, page and
// device. Packaging only, as asked.
export type WorkspaceFeature = 'records' | 'pipeline' | 'tasks' | 'reports' | 'email' | 'reminders' | 'chatpdf' | 'contactprivacy' | 'telephony' | 'calls' | 'whatsapp' | 'sales' | 'quotebot' | 'jobs' | 'opportunities' | 'trafficdetail' | 'lost' | 'wabot' | 'watemplates' | 'askops' | 'leadtier' | 'followups' | 'botlessons' | 'firstreply' | 'priority'

const WORKSPACE_FEATURES: Record<Workspace, ReadonlySet<WorkspaceFeature>> = {
  // 'sales' (2026-09-16): each business keeps its own sales ledger — Model Town
  // direct and the old lead-partner orders here, jersey sales on sports — with
  // a master view across both for the owner accounts (lib/salescore.ts).
  packaging: new Set<WorkspaceFeature>(['records', 'pipeline', 'tasks', 'reports', 'email', 'reminders', 'telephony', 'calls', 'whatsapp', 'sales', 'quotebot', 'jobs', 'opportunities', 'trafficdetail', 'lost',
    // WhatsApp assistant + template messages (2026-11-10): packaging only —
    // sports must not change at all (owner).
    'wabot', 'watemplates',
    // Ask ZeeOps (2026-12-01): the AI box for the Model Town sales agents
    // (lib/askops.ts). Packaging only, as the owner asked.
    'askops',
    // Lead quality tiers set by the sales person (2026-12-01, lib/leadtier.ts).
    'leadtier',
    // Split out of 'quotebot' (2026-12-03) so a workspace can have these three
    // screens without the assistant's admin run/test-send routes: the Daily
    // follow-ups page, the assistant-lessons page, and the "First response"
    // column on the leads table.
    'followups', 'botlessons', 'firstreply',
    // Lead priority Low/Med/High under the deal stage (2026-12-08, asked for
    // by the sports team; on all three dashboards).
    'priority']),
  // Sports carries the CRM as of 2026-08-29, at the user's request. The reason
  // it did not before was that it had nothing to run a CRM on: chat had been off
  // on all five sites since 2026-08-05 and the workspace had produced one lead
  // ever. Both facts changed — chat came back on 2026-08-13, and the Gmail quote
  // intake for the five sports sites (its own script, its own mailbox; see
  // scripts/sports-quote-intake-apps-script.gs) imported the real history the
  // same day this went in: 28 quote leads reaching back to 11 Apr 2026.
  //
  // 'email' followed hours later, once the reason it was off turned out not to
  // hold: it was off because the only sports member was a consumer Gmail account
  // that cannot consent to our INTERNAL Google OAuth app. But the sports side
  // has a real Google Workspace mailbox — info@thebaseballjerseys.com (MX
  // smtp.google.com), carrying the other four sites as send-as aliases — so the
  // Gmail connect has an account that can hold it, and each site can mail from
  // its own address through verifiedAliases().
  //
  // TWO THINGS STILL HAVE TO BE TRUE, and neither is decided here:
  //   1. That address must be a sports MEMBER. The callback requires the Google
  //      account to equal the member's own email exactly (it refuses a mismatch
  //      rather than sending from an unexpected address), so connecting it while
  //      logged in as somebody else cannot work.
  //   2. Its Workspace org must be the one the OAuth app is Internal to — the
  //      same org as dev@zeecustomboxes.com, the only account connected today.
  //      If it is a separate Workspace subscription, Google blocks consent at
  //      its own screen, and the fix is a second OAuth client owned by that org,
  //      chosen per workspace. Nothing here breaks either way: an unconnectable
  //      Connect button is inert.
  sports: new Set<WorkspaceFeature>(['chatpdf', 'records', 'pipeline', 'tasks', 'reports', 'reminders', 'email', 'contactprivacy', 'telephony', 'calls', 'whatsapp', 'sales',
    // Lead priority under the deal stage — the sports team asked (2026-12-08).
    'priority']),
  // ZeeDesk (2026-11-17) starts with the features an agent drives by hand. The
  // ones still not carried ('quotebot', 'wabot', 'jobs', 'opportunities') are
  // wired to the Model Town team's own mailbox, bot agents, estimator and
  // admin routes; each joins this set only once it reads those from the
  // workspace instead. (ZeeDesk's email and WhatsApp assistants do run, by team
  // and by site roster, not by these flags: see lib/quotebot.ts, lib/wabotsweep.ts.)
  // 'watemplates' is carried: template messages on ZeeDesk's own Meta line.
  // 'lost' (2026-11-30): a reason is required on every move to Lost, and the
  // Lost screen (app/zd/screens/Lost.tsx) lists them for winning back.
  // 'sales' (2026-11-20): ZeeDesk keeps its OWN ledger (stream zd_direct in
  // lib/salescore.ts, never part of the owners' master view) and sends PayPal
  // invoices from the same PayPal account as packaging; lib/paypalsync.ts
  // files a paid invoice in the ledger of the workspace its lead belongs to.
  // 'calls' (2026-11-25): its own line, +1 412 504 7473 (TWILIO_ZEEDESK_PHONE_NUMBER),
  // the same number its WhatsApp runs on at Meta.
  // 2026-12-03 (owner: everything the packaging dashboard has, ZeeDesk has too):
  // 'leadtier', and the three split out of 'quotebot' above ('followups',
  // 'botlessons', 'firstreply'). Each one's routes read only the member's own
  // workspace. 'quotebot' and 'telephony' themselves stay off: the first opens
  // admin run/test-send routes, the second would send ZeeDesk's WhatsApp
  // through Twilio instead of its own Meta line.
  zeedesk: new Set<WorkspaceFeature>(['records', 'pipeline', 'tasks', 'reports', 'email', 'reminders', 'trafficdetail', 'whatsapp', 'calls', 'sales', 'watemplates', 'lost',
    'leadtier', 'followups', 'botlessons', 'firstreply',
    // Jobs and Opportunities read the caller's own ledger, roster and sites
    // since lib/oppteam.ts and the workspace-scoped job store (2026-12-03).
    'jobs', 'opportunities',
    // The Ask box (owner, 2026-12-03): the snapshot is built by loaders that
    // already read the caller's own workspace, and the prompts name ZeeDesk.
    'askops',
    'priority']),
}

export function hasFeature(ws: Workspace, feature: WorkspaceFeature): boolean {
  return WORKSPACE_FEATURES[ws]?.has(feature) ?? false
}

// Who a lead belongs to when nobody has assigned it. Sports runs on ONE shared
// mailbox, so every sports lead is info@'s by default (owner, 2026-09-06) —
// applied at the read edge, so existing leads need no backfill and an explicit
// assignment still wins. Packaging keeps "unassigned" as a real state.
export const DEFAULT_LEAD_OWNER: Record<Workspace, string | null> = {
  packaging: null,
  zeedesk: null,
  sports: 'info@thebaseballjerseys.com',
}
export function defaultOwnerForSite(siteId: string): string | null {
  const ws = siteWorkspace(siteId)
  return ws ? DEFAULT_LEAD_OWNER[ws] : null
}

export function siteWorkspace(siteId: string): Workspace | null {
  if (SPORTS_SITES.includes(siteId)) return 'sports'
  if (PACKAGING_SITES.includes(siteId)) return 'packaging'
  if (ZEEDESK_SITES.includes(siteId)) return 'zeedesk'
  return null
}

export const WORKSPACE_LABEL: Record<Workspace, string> = {
  sports: 'Sports',
  packaging: 'Packaging',
  zeedesk: 'ZeeDesk',
}

// The product name printed INSIDE a file a workspace downloads (PDF metadata,
// export filenames). ZeeDesk is its own product: nothing it exports may carry
// the ZeeOps name (owner, 2026-11-20).
export function productName(ws: string): string {
  return ws === 'zeedesk' ? 'ZeeDesk' : 'ZeeOps'
}
/** Filename prefix for a workspace's exports: `zeedesk` or `zeeops-packaging`. */
export function exportStem(ws: string): string {
  return ws === 'zeedesk' ? 'zeedesk' : `zeeops-${ws}`
}

// ── Which dashboard a hostname serves ────────────────────────────────────────
// Both dashboards are ONE deployment behind two domains, and the workspace has
// always come from the account, never the URL. So a packaging login typed into
// sports.zeeops.dev signed in fine and dropped the packaging dashboard onto the
// sports domain. No data crossed over — every query is scoped to the member's
// own workspace — but a domain that answers to the other side's staff is not an
// isolated dashboard in any sense that matters to the people using it.
//
// A listed host now accepts ONLY its own workspace's accounts, at login and on
// every request after it. Hosts that are NOT listed (localhost, *.vercel.app
// previews) bind nothing and still reach either dashboard, so local work and
// preview deployments keep working.
export const HOST_WORKSPACES: Record<string, Workspace> = {
  'sports.zeeops.dev': 'sports',
  'chat.zeeops.dev': 'packaging',
  'crm.zeeops.dev': 'packaging',
  'app.zeedesk.dev': 'zeedesk',
  // The widget host. It serves the ZeeDesk sites' widget and API calls; bound
  // so that its login page can never admit another team's account.
  'chat.zeedesk.dev': 'zeedesk',
}

// Where to send someone who turned up at the wrong dashboard.
export const WORKSPACE_HOME: Record<Workspace, string> = {
  sports: 'https://sports.zeeops.dev',
  packaging: 'https://chat.zeeops.dev',
  zeedesk: 'https://app.zeedesk.dev',
}

export function workspaceForHost(host: string | null | undefined): Workspace | null {
  if (!host) return null
  return HOST_WORKSPACES[host.toLowerCase().split(':')[0].trim()] ?? null
}

// ── Widget geo-blocking ──────────────────────────────────────────────────────
// The chat widget is hidden from visitors in these South Asian countries.
// Codes are ISO 3166-1 alpha-2 (uppercase).
//
// SPORTS JOINED PACKAGING ON 2026-08-29, at the owner's request. The five
// sports sites sell uniforms to American teams; traffic from this region is
// suppliers and agencies pitching, not customers, and every one of those chats
// is an agent's time spent on nothing.
//
// Because the decision runs through siteWorkspace(), a site added to either
// roster is covered automatically — there is no second list to remember.
export const WIDGET_BLOCKED_COUNTRIES = new Set(['PK', 'IN', 'LK', 'BD', 'NP'])

// Should the widget be hidden for a visitor from `countryCode` on `siteId`?
//
// An UNKNOWN country ('') is never blocked. That is deliberate and worth
// keeping: the country comes from the edge header, and when it is missing the
// honest answer is "we don't know", not "assume the worst" — blocking on
// uncertainty would quietly cost real customers whenever the header failed.
export function isWidgetBlocked(siteId: string, countryCode: string): boolean {
  if (!countryCode) return false
  const ws = siteWorkspace(siteId)
  if (!ws) return false
  return WIDGET_BLOCKED_COUNTRIES.has(countryCode.toUpperCase())
}
