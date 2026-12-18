// Crawler / automated split for the visit counts, and the tally that uses it.
// Run: npm run test:botua
import assert from 'node:assert/strict'
import { isBotUA, automatedReason, classifyVisitors } from '../lib/botua.ts'
import { tally, type Bucket } from '../lib/analytics.ts'

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
assert.equal(isBotUA(CHROME), false)
assert.equal(isBotUA('facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)'), true)
assert.equal(isBotUA('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'), true)
assert.equal(isBotUA('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/120.0'), true)
assert.equal(isBotUA('python-requests/2.31'), true)
assert.equal(isBotUA(null), false)

const at = (s: number) => new Date(Date.UTC(2026, 11, 18, 10, 0, s)).toISOString()
assert.equal(automatedReason({ country: null, created_at: at(0), last_seen: at(1) }), 'no country, under 2 s')
assert.equal(automatedReason({ country: 'US', city: 'Ashburn', created_at: at(0), last_seen: at(1) }), 'data-centre town, under 2 s')
assert.equal(automatedReason({ country: 'US', city: 'Ashburn', created_at: at(0), last_seen: at(30) }), null, 'a person who stays is a person')
assert.equal(automatedReason({ country: 'GB', city: 'London', created_at: at(0), last_seen: at(1) }), null, 'a real place and a quick bounce is still a person')

// Hammering: one address, 5 quick sessions in 2 minutes
const ip = (n: string) => JSON.stringify({ u: 'https://x.com/', ip: n })
const rows = [
  ...[0, 10, 20, 30, 40].map((s, i) => ({ session_id: `h${i}`, user_agent: CHROME, country: 'US', city: 'Dallas', created_at: at(s), last_seen: at(s + 1), page_url: ip('1.2.3.4') })),
  { session_id: 'p1', user_agent: CHROME, country: 'US', city: 'Dallas', created_at: at(5), last_seen: at(1), page_url: ip('5.6.7.8') },
  { session_id: 'b1', user_agent: 'meta-externalagent/1.1', country: 'US', city: 'Prineville', created_at: at(6), last_seen: at(6), page_url: ip('9.9.9.9') },
]
const kinds = classifyVisitors(rows)
assert.equal(kinds.get('h0')?.kind, 'automated')
assert.equal(kinds.get('h4')?.kind, 'automated')
assert.equal(kinds.get('p1')?.kind, 'person')
assert.equal(kinds.get('b1')?.kind, 'bot')

// tally: without opts it counts every row exactly as before (sports); with
// opts it leaves crawlers/automated out and counts chat leads.
const PKT = 5 * 3600_000
const start = Date.UTC(2026, 11, 18) + 0, bucket: Bucket = { label: '18 Dec', start: start, end: start + 86_400_000 } as Bucket
const shift = (iso: string) => new Date(Date.parse(iso) - PKT + 3600_000).toISOString()
const vis = rows.map((r) => ({ ...r, created_at: shift(r.created_at), last_seen: shift(r.last_seen) }))
const chat = [{ created_at: vis[5].created_at, session_id: 'p1', message: 'hi' }, { created_at: vis[0].created_at, session_id: 'h0', message: 'x' }]
const plain = tally([bucket], vis, new Set(), chat, new Set())
assert.equal(plain.visitors[0], 7, 'no opts: every row counts (unchanged behaviour)')
assert.equal(plain.bots[0] + plain.automated[0] + plain.chatLeads[0], 0)
const split = tally([bucket], vis, new Set(), chat, new Set(), { kinds: classifyVisitors(vis), leadSessions: new Set(['p1']) })
assert.equal(split.visitors[0], 1, 'only the person')
assert.equal(split.bots[0], 1)
assert.equal(split.automated[0], 5)
assert.equal(split.chats[0], 2, 'chats are not touched by the split')
assert.equal(split.chatLeads[0], 1)
console.log('botua: all assertions passed')

// Visitors history date filter: never longer than 7 days, never the future.
import('../lib/visitwindow.ts').then(({ historyWindow }) => {
  const now = new Date('2026-12-18T05:00:00Z') // 10:00 PKT, 18 Dec
  assert.equal(historyWindow(null, null, now), null, 'no filter = the old rolling window')
  const one = historyWindow('2026-12-10', '2026-12-10', now)!
  assert.equal(one.from, '2026-12-09T19:00:00.000Z')
  assert.equal(one.to, '2026-12-10T19:00:00.000Z')
  const long = historyWindow('2026-11-01', '2026-12-31', now)!
  assert.equal(long.toDay, '2026-12-18', 'future end becomes today')
  assert.equal(long.fromDay, '2026-12-12', 'span clamped to the last 7 days')
  assert.equal(long.clamped, true)
  assert.equal(historyWindow('2026-12-15', '2026-12-10', now), null, 'reversed range refused')
  assert.equal(historyWindow('junk', null, now)!.fromDay, '2026-12-18', 'bad from = the to day')
  console.log('visitwindow: all assertions passed')
})

import('../lib/botua.ts').then(({ peopleWhoChatted, classifyVisitors: cv }) => {
  const k = peopleWhoChatted(cv([{ session_id: 'b', user_agent: 'Googlebot/2.1', created_at: at(0), last_seen: at(0), page_url: null }]), [{ session_id: 'b', message: 'hello' }])
  assert.equal(k.has('b'), false, 'a session that chatted is a person')
  const k2 = peopleWhoChatted(cv([{ session_id: 'b', user_agent: 'Googlebot/2.1', created_at: at(0), last_seen: at(0), page_url: null }]), [{ session_id: 'b', message: '(session started)' }])
  assert.equal(k2.get('b')?.kind, 'bot', 'a session-start marker is not a chat')
  console.log('peopleWhoChatted: all assertions passed')
})
