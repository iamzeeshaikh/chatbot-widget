// Reading ONE shared mailbox without an OAuth connection.
//
// The sites' info@ addresses all end in one Workspace mailbox. Its Gmail
// filters forward mail to the intake mailbox, but a filter never forwards
// what Gmail files under Spam, and Gmail files real customers there: 22 quote
// requests in one week (27 Nov to 3 Dec 2026) reached nobody. Nobody signs in
// to that mailbox to press "Connect Gmail", so the intake reads its Spam with
// the Workspace's service account (domain-wide delegation) instead.
//
// Deliberately narrow: only the mailboxes named in DWD_MAILBOXES can be
// reached this way, and the only caller is the intake's spam pass
// (lib/gmailintake.ts), which reads and never writes. The scope is
// gmail.modify because that is the Gmail scope the Workspace has granted this
// service account; nothing here modifies a message.
//
// Env: GOOGLE_DWD_SA_JSON = the service account key JSON, base64 (sensitive).
// Without it isDwdMailbox() is false everywhere and the spam pass is skipped.

import { createSign } from 'crypto'

/**
 * The only mailboxes delegation is ever used for. Every one of them is READ
 * ONLY here: lib/gmail.ts sendEmail() refuses to send from any of them.
 *
 * irish@theproductboxes.com (owner, 22 Dec 2026): the ZeeDesk CSR was
 * answering ZeeDesk customers from this mailbox, so those emails and the
 * prices in them never reached ZeeDesk. The reply sweep reads it ONLY for mail
 * to or from customers who already have a ZeeDesk lead (lib/emailsweep.ts,
 * WATCHED_MAILBOXES); the rest of the mailbox is The Product Boxes' own work
 * and is never read.
 */
export const DWD_MAILBOXES: readonly string[] = ['info@zeecustomboxes.com', 'irish@theproductboxes.com']

const SCOPE = 'https://www.googleapis.com/auth/gmail.modify'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'

interface ServiceAccount { client_email: string; private_key: string }
let parsed: { raw: string; sa: ServiceAccount | null } | null = null

function serviceAccount(): ServiceAccount | null {
  const raw = process.env.GOOGLE_DWD_SA_JSON ?? ''
  if (parsed && parsed.raw === raw) return parsed.sa
  let sa: ServiceAccount | null = null
  if (raw.trim()) {
    try {
      const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')
      const o = JSON.parse(text) as Partial<ServiceAccount>
      if (o.client_email && o.private_key) sa = { client_email: o.client_email, private_key: o.private_key }
    } catch { sa = null }
  }
  parsed = { raw, sa }
  return sa
}

export function isDwdMailbox(email: string | null | undefined): boolean {
  return !!serviceAccount() && DWD_MAILBOXES.includes(String(email ?? '').trim().toLowerCase())
}

/** A fresh access token for `mailbox`, minted by the service account. Throws with Google's reason. */
export async function dwdAccessToken(mailbox: string): Promise<{ token: string; expiresInMs: number }> {
  const sa = serviceAccount()
  const box = mailbox.trim().toLowerCase()
  if (!sa || !DWD_MAILBOXES.includes(box)) throw new Error(`Domain-wide Gmail access is not set up for ${mailbox}.`)
  const now = Math.floor(Date.now() / 1000)
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iss: sa.client_email, sub: box, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })}`
  const signature = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key).toString('base64url')
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
  })
  const j = await res.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error?: string; error_description?: string }
  if (!res.ok || !j.access_token) throw new Error(`Google refused domain-wide access to ${mailbox}: ${j.error_description || j.error || `status ${res.status}`}`)
  return { token: j.access_token, expiresInMs: (Number(j.expires_in) || 3600) * 1000 }
}
