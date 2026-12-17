// Email to the OWNER himself, per desk (owner, 2026-12-18: "always email me,
// even if I have push"). Sent from the packaging team's system mailbox
// (dev@zeecustomboxes.com, the same connected Gmail the health watch uses) —
// the only mailbox the server can send from that is not an agent's own.
//
// Each desk mails the owner's sign-in for that desk: packaging's admin login
// and ZeeDesk's admin login. OWNER_MAIL_TO (comma list) overrides both, so the
// address can change without a deploy of code. Never a customer, never staff.

import { connectionFor, googleConfig, sendEmail } from './gmail'
import type { Workspace } from './workspaces'

export const OWNER_MAIL_FROM = 'dev@zeecustomboxes.com'
const OWNER_BY_DESK: Record<'packaging' | 'zeedesk', string> = {
  packaging: 'shanimazhar82@gmail.com',
  zeedesk: 'shanzeeshan571@gmail.com',
}

export function ownerAddress(ws: Workspace): string | null {
  const env = String(process.env.OWNER_MAIL_TO ?? '').trim()
  if (env) return env
  return ws === 'packaging' || ws === 'zeedesk' ? OWNER_BY_DESK[ws] : null
}

export function deskLabel(ws: Workspace): string {
  return ws === 'zeedesk' ? 'ZeeDesk' : 'ZeeOps Packaging'
}

export function deskBaseUrl(ws: Workspace): string {
  return ws === 'zeedesk' ? 'https://app.zeedesk.dev' : 'https://chat.zeeops.dev'
}

/** Sends one email to the desk's owner. Never throws: returns what happened. */
export async function mailOwner(ws: Workspace, m: { subject: string; text: string; html?: string }): Promise<{ ok: boolean; to: string | null; error?: string }> {
  const to = ownerAddress(ws)
  if (!to) return { ok: false, to: null, error: 'no owner address for this desk' }
  try {
    const cfg = googleConfig('https://chat.zeeops.dev')
    if (!cfg) return { ok: false, to, error: 'Google OAuth is not configured' }
    const conn = await connectionFor(OWNER_MAIL_FROM)
    if (!conn || conn.revoked) return { ok: false, to, error: `${OWNER_MAIL_FROM} has no working Gmail connection` }
    await sendEmail(OWNER_MAIL_FROM, cfg, { from: OWNER_MAIL_FROM, fromName: deskLabel(ws), to, subject: m.subject, body: m.text, ...(m.html ? { html: m.html } : {}) })
    return { ok: true, to }
  } catch (e) {
    return { ok: false, to, error: e instanceof Error ? e.message : String(e) }
  }
}

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string))
