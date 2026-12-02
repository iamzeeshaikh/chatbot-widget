// Every PayPal invoice refusal is recorded and told to the admins, once per
// attempt, even when the safe-shape retry saved it: a refusal the team works
// around at night is a refusal nobody hears about (TCS-047, 1-2 Dec 2026).
//
// Rows: `crm_paypal_fail` on the reserved `zeeops-crm` site (registered in
// CRM_ROLES, so it can never show in a conversation). Packaging refusals push
// the same people the health watch pushes; a ZeeDesk lead's refusal pushes the
// ZeeDesk admins in ZeeDesk's own words.

import { supabase } from './supabase'
import { REMINDER_SITE } from './reminders'
import { sendPushToMember } from './push'
import { PUSH_TO, zeedeskTeam } from './healthwatch'
import { siteWorkspace } from './workspaces'
import type { PaypalRefusal } from './paypalinvoiceshape'

export const CRM_PAYPAL_FAIL_ROLE = 'crm_paypal_fail'
export const PAYPAL_FAIL_SESSION = 'zeeops-paypal-fail'

export interface InvoiceFailure {
  kind: 'invoice' | 'selftest'
  siteId: string | null
  leadId: string | null
  agent: string | null
  amount: number | null
  currency: string | null
  docNumber: string | null
  first: PaypalRefusal | null
  second: PaypalRefusal | null
  /** The safe shape (or the one-line invoice) went through after the refusal. */
  saved: boolean
  detail?: string
}

export async function reportInvoiceFailure(f: InvoiceFailure): Promise<string[]> {
  const at = new Date().toISOString()
  await supabase.from('chat_logs').insert({
    site_id: REMINDER_SITE, session_id: PAYPAL_FAIL_SESSION, role: CRM_PAYPAL_FAIL_ROLE,
    message: JSON.stringify({ ...f, at }),
  }).then(() => {}, () => {})

  const zeedesk = !!f.siteId && siteWorkspace(f.siteId) === 'zeedesk'
  const money = f.amount !== null && f.currency ? `${f.currency} ${f.amount.toFixed(2)}` : ''
  const why = (f.second ?? f.first)?.reason ?? f.detail ?? 'PayPal refused it'
  const who = f.agent ? f.agent.split('@')[0] : ''
  const title = f.kind === 'selftest'
    ? 'PayPal invoice self-test failed'
    : f.saved ? 'PayPal refused an invoice, simplified copy sent' : 'PayPal refused an invoice'
  const body = f.kind === 'selftest'
    ? `${why}. The nightly check could not create a test invoice; real invoices may fail tonight.`
    : [f.siteId, who, money, f.docNumber].filter(Boolean).join(' · ') + `. ${why}.` + (f.saved ? ' The customer still got an invoice for the same total.' : ' The agent was shown a one-line invoice option.')
  const how: string[] = []
  const tag = `paypal-fail-${f.leadId ?? 'selftest'}-${at.slice(0, 16)}`
  if (zeedesk) {
    const { admins } = await zeedeskTeam()
    for (const to of admins) {
      try { if (await sendPushToMember(to, 'zeedesk', { title, body, url: f.leadId ? `/#lead/${f.leadId}` : '/', tag }) > 0) how.push(`push:${to}`) } catch { /* next */ }
    }
  } else {
    for (const to of PUSH_TO) {
      try { if (await sendPushToMember(to, 'packaging', { title, body, url: f.leadId ? `/leads/${f.leadId}` : '/', tag }) > 0) how.push(`push:${to}`) } catch { /* next */ }
    }
  }
  return how
}
