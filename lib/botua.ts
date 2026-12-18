// Which visitor rows are bots (ported from WizPack f9bc55b, 18 Dec 2026; packaging
// + ZeeDesk only, sports counts as before). One copy, used by every count of visitors (the
// Overview chart, "Traffic by site", the Visitors tab and the chat funnel), so
// the same row is a bot on every screen. Pure, so the dashboard can use it too.
//
// Owner, 16 Dec 2026: gotopackaging.com showed 210 visits on 14 Dec, of which
// 158 were crawlers by their own user-agent (115 Meta, 23 Amazon, 14 bingbot,
// the rest Ahrefs, Googlebot, HubSpot). Across all sites that weekend about
// seven rows in ten were crawlers.
//
// Owner's decision, 16 Dec 2026: every count of Visits and Unique is REAL
// PEOPLE only. Two kinds of row are left out, and both stay listed, never
// deleted:
//   bot        the user-agent says so (it names a crawler, a headless browser,
//              a script).
//   automated  an ordinary browser user-agent, but kept conservative so no
//              real person is dropped: no country AND under 2 s on the site;
//              a data-centre town AND under 2 s; or hammering (one address
//              opening 5+ sessions inside 2 minutes, each under 2 s, or one
//              session opening 10+ pages at under 2 s a page).
//   A visitor with a country and 2 s or more on the site is a person.
import { asUtcIso, unpackVisitor } from './visitor'

const BOT_UA = new RegExp([
  'bot\\b', 'bot/', 'bot;', 'crawl', 'spider', 'slurp',
  'facebookexternalhit', 'facebookcatalog', 'meta-externalagent', 'meta-webindexer', 'developers\\.facebook\\.com',
  'AmazonSelectionExplorer', 'ahrefs', 'semrush', 'mj12', 'dotbot', 'petalbot', 'bytespider', 'yandex', 'baidu', 'sogou',
  'yeti/', 'duckduck', 'applebot', 'storebot', 'google-inspectiontool', 'googleother', 'feedfetcher', 'mediapartners',
  'adsbot', 'gptbot', 'chatgpt', 'oai-searchbot', 'claudebot', 'anthropic', 'perplexity', 'ccbot', 'amazonbot',
  'hubspot', 'headlesschrome', 'lighthouse', 'pagespeed', 'gtmetrix', 'pingdom', 'uptime', 'statuscake',
  'python', 'curl/', 'wget', 'go-http', 'java/', 'okhttp', 'axios', 'node-fetch', 'scrapy', 'phantomjs',
  'puppeteer', 'playwright', 'selenium', 'ia_archiver', 'archive\\.org', 'bingpreview',
].join('|'), 'i')

/** The user-agent names a crawler, a headless browser or a script. */
export function isBotUA(userAgent: string | null | undefined): boolean {
  return !!userAgent && BOT_UA.test(userAgent)
}

// Towns that are mostly cloud data centres (Meta, Google, Amazon, Microsoft),
// where a "visitor" is almost always a machine. Big cities are left off on
// purpose: they would flag real people.
const DATA_CENTRE_CITIES = new Set([
  'new albany', 'dekalb', 'gallatin', 'prineville', 'ashburn', 'forest city', 'altoona', 'los lunas', 'eagle mountain',
  'papillion', 'henrico', 'sarpy', 'kuna', 'council bluffs', 'the dalles', 'lenoir', 'moncks corner', 'pryor',
  'midlothian', 'boardman', 'hilliard', 'quincy', 'boydton',
])

export interface AutomatedInput {
  country?: string | null; city?: string | null; created_at?: string | null; last_seen?: string | null
}

const SHORT_MS = 2000

/** Milliseconds between the session's first and last sign of life, or null. */
function onSiteMs(v: AutomatedInput): number | null {
  const a = Date.parse(asUtcIso(v.created_at ?? null) ?? ''), b = Date.parse(asUtcIso(v.last_seen ?? null) ?? '')
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, b - a) : null
}

/** Why one row on its own looks automated, or null. Not for bot UAs. */
export function automatedReason(v: AutomatedInput & { page_url?: string | null }): string | null {
  const ms = onSiteMs(v)
  const short = ms !== null && ms < SHORT_MS
  if (short && !v.country) return 'no country, under 2 s'
  if (short && v.city && DATA_CENTRE_CITIES.has(v.city.trim().toLowerCase())) return 'data-centre town, under 2 s'
  if (v.page_url !== undefined && ms !== null) {
    const pages = unpackVisitor(v.page_url ?? null).history.length
    if (pages >= 10 && ms < pages * SHORT_MS) return `${pages} pages in ${Math.round(ms / 1000)} s`
  }
  return null
}

export type VisitorKind = 'person' | 'automated' | 'bot'
export interface VisitorRowIn extends AutomatedInput { session_id: string; user_agent?: string | null; page_url?: string | null }

/**
 * Every row's kind, by session id: bot (user-agent), automated (the rules
 * above, including the address that hammers), or person. Pass ALL the rows of
 * the window, so the hammering rule sees every session of an address.
 */
export function classifyVisitors(rows: VisitorRowIn[]): Map<string, { kind: VisitorKind; reason: string | null }> {
  const out = new Map<string, { kind: VisitorKind; reason: string | null }>()
  const byIp = new Map<string, { sid: string; at: number }[]>()
  for (const v of rows) {
    if (isBotUA(v.user_agent)) { out.set(v.session_id, { kind: 'bot', reason: null }); continue }
    const why = automatedReason(v)
    out.set(v.session_id, why ? { kind: 'automated', reason: why } : { kind: 'person', reason: null })
    const ms = onSiteMs(v)
    const ip = unpackVisitor(v.page_url ?? null).ip
    if (ip && ms !== null && ms < SHORT_MS) {
      const at = Date.parse(asUtcIso(v.created_at ?? null) ?? '')
      if (Number.isFinite(at)) { const l = byIp.get(ip) ?? []; l.push({ sid: v.session_id, at }); byIp.set(ip, l) }
    }
  }
  for (const list of byIp.values()) {
    if (list.length < 5) continue
    list.sort((x, y) => x.at - y.at)
    for (let i = 0, j = 0; j < list.length; j++) {
      while (list[j].at - list[i].at > 120_000) i++
      if (j - i + 1 >= 5) for (let k = i; k <= j; k++) {
        const cur = out.get(list[k].sid)
        if (cur?.kind === 'person') out.set(list[k].sid, { kind: 'automated', reason: 'one address, 5+ quick sessions in 2 minutes' })
      }
    }
  }
  return out
}

/** ZeeOps/ZeeDesk (18 Dec 2026): anyone who sent a chat message is a person,
 *  whatever their browser or timing says, so a conversation is never counted
 *  or hidden as a crawler. Returns the same map with those sessions removed. */
export function peopleWhoChatted<T>(kinds: Map<string, T>, chatRows: { session_id: string; message?: string }[]): Map<string, T> {
  for (const r of chatRows) if (r.message !== '(session started)') kinds.delete(r.session_id)
  return kinds
}
