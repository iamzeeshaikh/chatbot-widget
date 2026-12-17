// The owner's evening email — loads and sends (words in lib/ownerdigestcore.ts).
// Driven by the opp-alerts cron (every 5 minutes): from 20:00 PKT, once per
// desk per Karachi day. The ledger row is written BEFORE the email (claim then
// send), so a retry never mails twice; a failed send is recorded on that row's
// result and surfaced in the run's errors (and by the health watch).

import { supabase } from './supabase'
import { REMINDER_SITE } from './reminders'
import { pktDayKey } from './datetime'
import { loadOpportunities, type OppItem } from './opportunityload'
import { CRM_OPP_ALERT_ROLE, inQuiet, pktHour } from './oppalerts'
import { deskAdmin, OPP_WORKSPACES, type OppWorkspace } from './oppalertsweep'
import { buildDigest, DIGEST_HOUR, type DigestItem } from './ownerdigestcore'
import { deskBaseUrl, deskLabel, mailOwner, ownerAddress } from './ownermail'

export const OWNER_DIGEST_SESSION = 'zeeops-owner-digest'

const item = (x: OppItem): DigestItem => ({
  id: x.id, name: x.name, siteName: x.siteName, owner: x.owner, ownerName: x.ownerName,
  hours: x.hours, quote: x.quote, draftAt: x.draftAt,
  invoice: x.invoice ? { label: x.invoice.label, amount: x.invoice.amount, sentAt: x.invoice.sentAt } : null,
})

export interface OwnerDigestRun {
  ws: OppWorkspace
  due: boolean
  why?: string
  to: string | null
  subject?: string
  counts?: Record<string, number>
  sent?: boolean
  error?: string
  preview?: string
}

async function alreadySent(key: string): Promise<boolean> {
  const { data } = await supabase.from('chat_logs').select('id')
    .eq('site_id', REMINDER_SITE).eq('session_id', OWNER_DIGEST_SESSION).eq('role', CRM_OPP_ALERT_ROLE)
    .like('message', `%"k":"${key}"%`).limit(1)
  return (data?.length ?? 0) > 0
}

export async function runOwnerDigest(opts: { dry?: boolean; now?: Date; force?: boolean; only?: OppWorkspace } = {}): Promise<OwnerDigestRun[]> {
  const now = opts.now ?? new Date()
  const out: OwnerDigestRun[] = []
  const desks = opts.only ? [opts.only] : [...OPP_WORKSPACES]
  for (const ws of desks) {
    const to = ownerAddress(ws)
    const key = `ownerdigest:${ws}:${pktDayKey(now)}`
    if (!opts.force && (pktHour(now) < DIGEST_HOUR || inQuiet(now))) { out.push({ ws, due: false, why: 'before 20:00 PKT', to }); continue }
    if (!opts.force && await alreadySent(key)) { out.push({ ws, due: false, why: 'already sent today', to }); continue }
    try {
      const data = await loadOpportunities(deskAdmin(ws))
      const d = buildDigest({
        desk: deskLabel(ws), base: deskBaseUrl(ws), now,
        waiting: data.waiting.map(item), noHuman: data.noHuman.map(item), drafts: (data.drafts ?? []).map(item),
        hot: data.hot.map(item), invoices: data.invoices.map(item),
      })
      if (opts.dry) { out.push({ ws, due: true, to, subject: d.subject, counts: d.counts, preview: d.text }); continue }
      const { error } = await supabase.from('chat_logs').insert({
        site_id: REMINDER_SITE, session_id: OWNER_DIGEST_SESSION, role: CRM_OPP_ALERT_ROLE,
        message: JSON.stringify({ k: key, kind: 'ownerdigest', to, subject: d.subject, counts: d.counts, at: now.toISOString() }),
      })
      if (error) { out.push({ ws, due: true, to, error: `ledger: ${error.message}` }); continue }
      const r = await mailOwner(ws, { subject: d.subject, text: d.text, html: d.html })
      if (!r.ok) {
        // Recorded so the health watch can see it; the claim stays (no repeat mail storm).
        await supabase.from('chat_logs').insert({
          site_id: REMINDER_SITE, session_id: OWNER_DIGEST_SESSION, role: CRM_OPP_ALERT_ROLE,
          message: JSON.stringify({ k: `${key}:failed`, kind: 'ownerdigest-failed', error: r.error, at: new Date().toISOString() }),
        })
      }
      out.push({ ws, due: true, to, subject: d.subject, counts: d.counts, sent: r.ok, ...(r.error ? { error: r.error } : {}) })
    } catch (e) {
      out.push({ ws, due: true, to, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return out
}
