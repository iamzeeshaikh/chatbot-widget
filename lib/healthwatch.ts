// The watchman. Every ten minutes it looks for the signs that something of
// ours has gone wrong quietly, and tells the admins once.
//
// Why it exists: between 2026-11-13 and 2026-11-17 the email sweep wrote the
// same emails again and again (a silent 1000-row cap), one mailbox ended up
// refused by Gmail for most of a day, and the first anyone knew was an agent
// asking on WhatsApp at 11 pm. Every one of those signs was sitting in the
// database for days. Nothing was reading them.
//
// What it checks, all from rows that already exist (no Gmail calls):
//   • duplicates   the same Gmail message recorded twice on one lead
//   • runaway      far more email rows written in an hour than a team can send
//   • mailbox      Gmail has kept one mailbox paused for 45 minutes or more
//   • sweep        the reply check has not finished a run for 20 minutes
//   • botprice     a website chat bot told a visitor a price (lib/botprice.ts
//                  keeps one out of every reply; this is for the day it fails)
//   • ppnumber     PayPal's own next invoice number is a test number, and the
//                  reset that puts it back on the real series did not work
//   • nothinghidden the "nothing hidden" watchman (lib/nothinghidden.ts) has not
//                  stored a run for 150 minutes; it runs hourly
//
// An alert is claimed in the ledger before it is sent, and not repeated for the
// same problem for six hours.

import { SPAM_CHECK_SITES } from './spamcheckcore'
import { supabase, fetchAllPages } from './supabase'
import { REMINDER_SITE } from './reminders'
import { CRM_EMAIL_ROLE } from './crmemail'
import { CRM_EMAIL_IN_ROLE, CRM_EMAIL_SWEEP_ROLE } from './emailreply'
import { GMAIL_COOLDOWN_ROLE, GMAIL_COOLDOWN_SESSION, connectionFor, googleConfig, sendEmail } from './gmail'
import { sendPushToMember } from './push'
import { formatDateTime } from './datetime'
import { HARDCODED_ACCOUNTS } from './auth'
import { priceIn } from './botprice'
import { paypalConfigured, restoreNumberSeries } from './paypalapi'
import { NH_RUN_ROLE, NH_WORKSPACES, nhSession } from './nothinghiddencore'

export const CRM_HEALTH_ALERT_ROLE = 'crm_health_alert'
export const HEALTH_ALERT_SESSION = 'zeeops-crm-health'

const HOUR = 60 * 60_000
const REPEAT_AFTER_MS = 6 * HOUR
const DUP_WINDOW_MS = 3 * HOUR
const RUNAWAY_PER_HOUR = 400
const PAUSED_FOR_MS = 45 * 60_000
const SWEEP_STALE_MS = 20 * 60_000
const NH_STALE_MS = 150 * 60_000
/** Who hears about it: the mailbox the owner reads, and where it is sent from. */
const ALERT_FROM = 'dev@zeecustomboxes.com'
const ALERT_TO = ['dev@zeecustomboxes.com', 'shanimazhar82@gmail.com']
export const PUSH_TO = ['dev@zeecustomboxes.com', 'shanimazhar82@gmail.com', 'uzairzia19@gmail.com']
const PUBLIC_BASE = 'https://chat.zeeops.dev'
const ZEEDESK_BASE = 'https://app.zeedesk.dev'

export interface Problem {
  key: string; title: string; body: string
  /** Set when the problem is also the ZeeDesk team's to know about: the same
   *  news in that team's own words, for its admins (see tell). */
  zeedesk?: { title: string; body: string }
}

/** The ZeeDesk team, read only once something that may concern it has been
 *  found: every member's address (to tell whose mailbox it is) and its admins. */
export async function zeedeskTeam(): Promise<{ members: Set<string>; admins: string[] }> {
  const builtIn = HARDCODED_ACCOUNTS.filter((a) => a.workspace === 'zeedesk').map((a) => a.email.toLowerCase())
  const members = new Set<string>(builtIn)
  const admins = new Set<string>(builtIn)
  try {
    const { data } = await supabase.from('members').select('email, role').eq('workspace', 'zeedesk')
    for (const m of data ?? []) {
      const e = String(m.email ?? '').trim().toLowerCase()
      if (!e) continue
      members.add(e)
      if (m.role === 'admin') admins.add(e)
    }
  } catch { /* the built-in admin is still told */ }
  return { members, admins: [...admins] }
}
export interface EmailRow { role: string; session_id: string; message: string; created_at: string }
export interface PauseRow { message: string; created_at: string }

/** The database returns times without a zone; they are UTC, whatever the machine thinks. */
function utcMs(ts: string): number {
  return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? ts : `${ts}Z`)
}

function gmailIdOf(message: string): string | null {
  try { return String((JSON.parse(message) as { gmailId?: string }).gmailId ?? '') || null } catch { return null }
}

/** Pure. The same Gmail message on the same lead more than once. */
export function findDuplicates(rows: EmailRow[]): { count: number; leads: number } {
  const seen = new Set<string>()
  const leads = new Set<string>()
  let count = 0
  for (const r of rows) {
    const id = gmailIdOf(r.message)
    if (!id) continue
    const k = `${r.role}|${r.session_id}|${id}`
    if (seen.has(k)) { count++; leads.add(r.session_id) } else seen.add(k)
  }
  return { count, leads: leads.size }
}

/** Pure. Mailboxes Gmail has kept paused, back to back, for PAUSED_FOR_MS or more. */
export function longPauses(rows: PauseRow[], now: number): { email: string; since: number; until: number }[] {
  const by = new Map<string, { at: number; until: number }[]>()
  for (const r of rows) {
    try {
      const o = JSON.parse(r.message) as { email?: string; until?: number }
      if (!o.email || !Number(o.until)) continue
      const list = by.get(o.email) ?? []
      list.push({ at: utcMs(r.created_at), until: Number(o.until) })
      by.set(o.email, list)
    } catch { /* skip */ }
  }
  const out: { email: string; since: number; until: number }[] = []
  for (const [email, list] of by) {
    list.sort((a, b) => b.at - a.at)
    // Still current: nothing has shown the mailbox working since. Background
    // work stays away for up to two hours after a pause, so silence that long
    // is not recovery.
    if (now - list[0].until > 2.25 * HOUR) continue
    let since = list[0].at
    for (const p of list.slice(1)) {
      // The older pause ran into the newer one, give or take the time we stay away afterwards.
      if (since - p.until > 2.25 * HOUR) break
      since = p.at
    }
    if (now - since >= PAUSED_FOR_MS) out.push({ email, since, until: list[0].until })
  }
  return out
}

async function inspect(now: number): Promise<Problem[]> {
  const problems: Problem[] = []

  // Emails written lately, both directions, read to the end in pages.
  const since = new Date(now - DUP_WINDOW_MS).toISOString()
  const rows = await fetchAllPages<EmailRow>(() => supabase
    .from('chat_logs')
    .select('role, session_id, message, created_at')
    .in('role', [CRM_EMAIL_ROLE, CRM_EMAIL_IN_ROLE])
    .gte('created_at', since)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true }), 30_000)
  const dup = findDuplicates(rows)
  if (dup.count >= 3) {
    problems.push({
      key: 'duplicates',
      title: 'Emails are being recorded twice',
      body: `${dup.count} emails were written a second time in the last 3 hours, on ${dup.leads} leads. Nothing is sent to customers twice, but this is how the Gmail lockout of 17 November started. It needs looking at now.`,
    })
  }
  const lastHour = rows.filter((r) => utcMs(r.created_at) > now - HOUR).length
  if (lastHour > RUNAWAY_PER_HOUR) {
    problems.push({
      key: 'runaway',
      title: 'Far too many email rows in one hour',
      body: `${lastHour} email rows were written in the last hour. A normal busy hour is under 100. Something is writing in a loop.`,
    })
  }

  const { data: pauses } = await supabase
    .from('chat_logs')
    .select('message, created_at')
    .eq('role', GMAIL_COOLDOWN_ROLE)
    .eq('session_id', GMAIL_COOLDOWN_SESSION)
    .gte('created_at', new Date(now - 12 * HOUR).toISOString())
    .order('created_at', { ascending: false })
    .limit(900)
  const paused = longPauses(pauses ?? [], now)
  // A paused mailbox may be a ZeeDesk agent's; that team's admins hear of
  // theirs (and only theirs) too.
  const zd = paused.length ? await zeedeskTeam() : null
  for (const p of paused) {
    const mins = Math.round((now - p.since) / 60_000)
    const length = mins >= 120 ? `${Math.round(mins / 60)} hours` : `${mins} minutes`
    const since = formatDateTime(new Date(p.since).toISOString())
    problems.push({
      key: `mailbox:${p.email}`,
      title: `Gmail is refusing ${p.email}`,
      body: `Gmail has kept ${p.email} paused for ${length} (since ${since}). That agent cannot send from ZeeOps and their customers' replies are not arriving on the record. They should work from another connected mailbox until it clears.`,
      ...(zd?.members.has(p.email.trim().toLowerCase()) ? {
        zeedesk: {
          title: `Gmail is refusing ${p.email}`,
          body: `Gmail has kept ${p.email} paused for ${length} (since ${since}). That agent cannot send email from a lead's record and their customers' replies are not arriving on it. They should read and answer in Gmail itself until it clears.`,
        },
      } : {}),
    })
  }

  const { data: sweeps } = await supabase
    .from('chat_logs')
    .select('created_at')
    .eq('role', CRM_EMAIL_SWEEP_ROLE)
    .order('created_at', { ascending: false })
    .limit(1)
  const last = sweeps?.[0]?.created_at ? utcMs(sweeps[0].created_at) : 0
  if (last && now - last > SWEEP_STALE_MS) {
    problems.push({
      key: 'sweep',
      title: 'The reply check has stopped',
      body: `ZeeOps last finished checking Gmail for customer replies ${Math.round((now - last) / 60_000)} minutes ago; it should run every 5. Replies are not reaching the records.`,
      // One reply check serves every team's mailboxes, ZeeDesk's included.
      zeedesk: {
        title: 'Customer replies are not arriving',
        body: `Gmail was last checked for customer replies ${Math.round((now - last) / 60_000)} minutes ago, and it should be every few minutes. New replies are not reaching the lead records. Read them in Gmail itself until this clears; it has been reported.`,
      },
    })
  }
  // The "nothing hidden" watchman itself (cron every 15 minutes). A watchman
  // that stopped would leave every hidden record hidden again, silently.
  for (const ws of NH_WORKSPACES) {
    const { data: nh } = await supabase
      .from('chat_logs')
      .select('created_at')
      .eq('site_id', REMINDER_SITE)
      .eq('session_id', nhSession(ws))
      .eq('role', NH_RUN_ROLE)
      .order('created_at', { ascending: false })
      .limit(1)
    const lastNh = nh?.[0]?.created_at ? utcMs(nh[0].created_at) : 0
    if (lastNh && now - lastNh > NH_STALE_MS) {
      problems.push({
        key: `nothinghidden:${ws}`,
        title: `The "nothing hidden" check has stopped (${ws === 'zeedesk' ? 'ZeeDesk' : 'packaging'})`,
        body: `The check that every stored enquiry is on a screen last ran ${Math.round((now - lastNh) / 60_000)} minutes ago; it should run every 15. Until it runs again, a lead or reply that no list shows would go unnoticed.`,
      })
    }
  }

  // A bot that told a visitor a price. Every reply is checked before it is
  // shown, so a hit here means that check was bypassed or has a blind spot.
  const { data: said } = await supabase
    .from('chat_logs')
    .select('site_id, session_id, message')
    .eq('role', 'assistant')
    .gte('created_at', new Date(now - DUP_WINDOW_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(900)
  const maybe = (said ?? []).filter((r) => priceIn(String(r.message ?? '')))
  if (maybe.length) {
    // A sum the visitor typed first and the bot repeated is not a price of ours.
    const { data: typed } = await supabase
      .from('chat_logs')
      .select('session_id, message')
      .eq('role', 'user')
      .in('session_id', [...new Set(maybe.map((r) => r.session_id))].slice(0, 100))
      .limit(900)
    const theirs = new Map<string, string>()
    for (const r of typed ?? []) theirs.set(r.session_id, `${theirs.get(r.session_id) ?? ''}\n${r.message ?? ''}`)
    const priced = maybe.filter((r) => priceIn(String(r.message ?? ''), theirs.get(r.session_id) ?? ''))
    if (priced.length) {
      const sites = [...new Set(priced.map((r) => r.site_id))]
      problems.push({
        key: 'botprice',
        title: 'The chat bot told a visitor a price',
        body: `${priced.length} bot ${priced.length === 1 ? 'reply' : 'replies'} in the last 3 hours stated a price (${sites.slice(0, 6).join(', ')}), for example "${priceIn(String(priced[0].message), theirs.get(priced[0].session_id) ?? '')}". The bot must never give a price; only a person does, in the custom quote. The check that keeps prices out of its replies has missed these.`,
      })
    }
  }

  // PayPal's own invoice counter. A test draft with a made-up number leaves
  // that number as the one PayPal's screen gives the next real invoice. The
  // reset runs here too, so a stray test script is mended within minutes.
  if (paypalConfigured()) {
    try {
      const series = await restoreNumberSeries()
      if (!series.ok) {
        problems.push({
          key: 'ppnumber',
          title: 'PayPal would number the next invoice with a test number',
          body: `An invoice made in PayPal's own screen right now would be numbered "${series.next}". A test draft left that number behind and the automatic reset did not put the real series back. Until it is mended, type the invoice number by hand when making an invoice in PayPal.`,
        })
      }
    } catch { /* PayPal unreachable is the invoice self-test's alert, not this one */ }
  }
  // The owner's own emails (evening report, speed ladder): a send that failed
  // leaves a "-failed" row. And the ladder itself must keep running.
  try {
    const { data: ownerRows } = await supabase.from('chat_logs').select('session_id, message, created_at')
      .eq('site_id', REMINDER_SITE).eq('role', 'crm_opp_alert').in('session_id', ['zeeops-owner-digest', 'zeeops-speed-ladder'])
      .gte('created_at', new Date(now - 26 * HOUR).toISOString()).order('created_at', { ascending: false }).limit(1000)
    const failed = (ownerRows ?? []).filter((r) => /"kind":"(ownerdigest-failed|ladder-owner-failed)"/.test(String(r.message)))
    if (failed.length) {
      let why = ''
      try { why = String(JSON.parse(String(failed[0].message)).error ?? '') } catch { /* keep empty */ }
      problems.push({
        key: 'ownermail',
        title: 'Emails to the owner are failing',
        body: `${failed.length} email${failed.length === 1 ? '' : 's'} to the owner (the evening report or a "no reply after 15 minutes" alert) could not be sent in the last day${why ? `: ${why}` : ''}. Check the Gmail connection of dev@zeecustomboxes.com.`,
      })
    }
    const beats = (ownerRows ?? []).filter((r) => r.session_id === 'zeeops-speed-ladder')
    const lastBeat = beats[0]?.created_at ? utcMs(beats[0].created_at) : 0
    if (!lastBeat || now - lastBeat > 2 * HOUR) {
      problems.push({
        key: 'speedladder',
        title: 'The fast-reply alerts have stopped',
        body: `The check that pushes the team leads after 5 minutes and emails the owner after 15 minutes without a reply has not run for over 2 hours. New chats and enquiries are not being escalated.`,
      })
    }
  } catch { /* the next run reads again */ }
  // The website chat assistant's nightly review (lib/chatlearn.ts, 02:30 PKT):
  // every run leaves a crm_chat_learn row per team, even one that finds nothing.
  // Checked from the morning after it first ships (its first run is 18 Dec 2026, 21:30 UTC).
  if (now >= Date.parse('2026-12-19T00:30:00Z')) try {
    const { data: learnRows } = await supabase.from('chat_logs').select('session_id, message, created_at')
      .eq('site_id', REMINDER_SITE).eq('role', 'crm_chat_learn').in('session_id', ['zeeops-chat-learn', 'zeeops-chat-learn-zeedesk'])
      .gte('created_at', new Date(now - 30 * HOUR).toISOString()).order('created_at', { ascending: false }).limit(50)
    for (const [session, team] of [['zeeops-chat-learn', 'packaging'], ['zeeops-chat-learn-zeedesk', 'ZeeDesk']] as const) {
      const newest = (learnRows ?? []).find((r) => r.session_id === session)
      let failedWhy = ''
      try { const o = newest ? JSON.parse(String(newest.message)) : null; if (o && o.ok === false) failedWhy = String(o.why ?? 'failed') } catch { /* skip */ }
      if (!newest || failedWhy) {
        problems.push({
          key: `chatlearn-${team === 'ZeeDesk' ? 'zeedesk' : 'packaging'}`,
          title: `The chat assistant's nightly review (${team}) did not run`,
          body: newest
            ? `Last night's review of the ${team} website chats failed: ${failedWhy}. The assistant keeps its current lessons; marked mistakes still reach it.`
            : `No review of the ${team} website chats in the last 30 hours (it runs at 2:30 AM). Check the cron /api/crm/bot-learn?part=chat.`,
        })
      }
    }
  } catch { /* the next run reads again */ }
  // The 10-minute spam check (lib/spamcheck.ts) leaves a ledger row for every
  // lead it reads. Leads arrived (2 to 24 hours ago) but no row in a day = it
  // stopped, or the model is refusing every call.
  if (now >= Date.parse('2026-12-19T00:30:00Z')) try {
    const [{ count: arrived }, { count: read }] = await Promise.all([
      supabase.from('leads').select('id', { count: 'exact', head: true }).in('site_id', SPAM_CHECK_SITES)
        .gte('created_at', new Date(now - 24 * HOUR).toISOString()).lte('created_at', new Date(now - 2 * HOUR).toISOString()),
      supabase.from('chat_logs').select('id', { count: 'exact', head: true })
        .eq('site_id', REMINDER_SITE).eq('session_id', 'zeeops-spam-check').eq('role', 'crm_spam_check')
        .gte('created_at', new Date(now - 26 * HOUR).toISOString()),
    ])
    if ((arrived ?? 0) >= 3 && (read ?? 0) === 0) {
      problems.push({
        key: 'spamcheck',
        title: 'The spam check has stopped',
        body: `${arrived} leads arrived in the last day and the 10-minute spam check read none of them. Scams and pitches are not being marked. Check the cron /api/crm/spam-check and the Claude key.`,
      })
    }
  } catch { /* the next run reads again */ }
  return problems
}

async function recentlyAlerted(now: number): Promise<Set<string>> {
  const { data } = await supabase
    .from('chat_logs')
    .select('message')
    .eq('role', CRM_HEALTH_ALERT_ROLE)
    .eq('session_id', HEALTH_ALERT_SESSION)
    .gte('created_at', new Date(now - REPEAT_AFTER_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(200)
  const out = new Set<string>()
  for (const r of data ?? []) {
    try { out.add(String((JSON.parse(r.message) as { key?: string }).key ?? '')) } catch { /* skip */ }
  }
  return out
}

async function tell(p: Problem): Promise<string[]> {
  const how: string[] = []
  for (const to of PUSH_TO) {
    try {
      const n = await sendPushToMember(to, 'packaging', { title: `ZeeOps problem: ${p.title}`, body: p.body, url: '/', tag: `health-${p.key}`, sticky: true })
      if (n > 0) how.push(`push:${to}`)
    } catch { /* the email below still goes */ }
  }
  try {
    const cfg = googleConfig(PUBLIC_BASE)
    const conn = cfg ? await connectionFor(ALERT_FROM) : null
    if (cfg && conn && !conn.revoked) {
      await sendEmail(ALERT_FROM, cfg, {
        from: ALERT_FROM, to: ALERT_TO.join(', '),
        subject: `ZeeOps problem: ${p.title}`,
        body: `${p.body}\n\nThis is an automatic check that runs every 10 minutes. The same problem is not reported again for 6 hours.`,
      })
      how.push('email')
    }
  } catch (e) {
    how.push(`email failed: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (p.zeedesk) how.push(...await tellZeedesk(p.key, p.zeedesk))
  return how
}

/** The ZeeDesk admins' copy: a push on their own devices, in their own words.
 *  An admin with no device gets it as a note to self from their own connected
 *  Gmail (the only mailbox that can be sent from on their behalf), unless that
 *  is the very mailbox Gmail is refusing. Nothing here names the other desk. */
async function tellZeedesk(key: string, msg: { title: string; body: string }): Promise<string[]> {
  const how: string[] = []
  const { admins } = await zeedeskTeam()
  for (const to of admins) {
    let devices = 0
    try {
      devices = await sendPushToMember(to, 'zeedesk', { title: `ZeeDesk problem: ${msg.title}`, body: msg.body, url: '/', tag: `health-${key}`, sticky: true })
    } catch { /* the note to self below is still tried */ }
    if (devices > 0) { how.push(`zeedesk push:${to}`); continue }
    if (key === `mailbox:${to}`) { how.push(`zeedesk unreachable:${to} (no device, own mailbox paused)`); continue }
    try {
      const cfg = googleConfig(ZEEDESK_BASE)
      const conn = cfg ? await connectionFor(to) : null
      if (!cfg || !conn || conn.revoked) { how.push(`zeedesk unreachable:${to} (no device, no connected Gmail)`); continue }
      await sendEmail(to, cfg, {
        from: to, to,
        subject: `ZeeDesk problem: ${msg.title}`,
        body: `${msg.body}\n\nThis is an automatic check. The same problem is not reported again for 6 hours. Turn on Alerts in ZeeDesk to get these on your device.`,
      })
      how.push(`zeedesk email:${to}`)
    } catch (e) {
      how.push(`zeedesk email failed:${to}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return how
}

export interface HealthRun { ok: boolean; problems: Problem[]; alerted: { key: string; how: string[] }[]; dry: boolean }

export async function runHealthWatch(opts: { dry?: boolean; now?: Date } = {}): Promise<HealthRun> {
  const now = (opts.now ?? new Date()).getTime()
  const problems = await inspect(now)
  const alerted: { key: string; how: string[] }[] = []
  if (opts.dry || problems.length === 0) return { ok: problems.length === 0, problems, alerted, dry: !!opts.dry }
  const done = await recentlyAlerted(now)
  for (const p of problems) {
    if (done.has(p.key)) continue
    // Claim first: a crash after this loses one alert rather than repeating it every run.
    const { error } = await supabase.from('chat_logs').insert({
      site_id: REMINDER_SITE, session_id: HEALTH_ALERT_SESSION, role: CRM_HEALTH_ALERT_ROLE,
      message: JSON.stringify({ key: p.key, title: p.title, body: p.body, at: new Date(now).toISOString() }),
    })
    if (error) continue
    alerted.push({ key: p.key, how: await tell(p) })
  }
  return { ok: false, problems, alerted, dry: false }
}
