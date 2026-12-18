// The encrypted caller token the ring puts on each browser leg (lib/callerid.ts
// explains why). Kept apart from lib/callerid.ts so the Twilio webhook that
// seals it does not load the lead-record module graph on a cold start.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { appSecret } from './auth'

const TOKEN_TTL_MS = 15 * 60_000
function key(): Buffer {
  // Domain-separated from every other use of the app secret.
  return createHash('sha256').update(`zeeops-call-card|${appSecret()}`).digest()
}

export function sealCallCard(from: string, to: string, now = Date.now()): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key(), iv)
  const body = Buffer.concat([c.update(JSON.stringify({ f: from, t: to, x: now + TOKEN_TTL_MS }), 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url')
}

export function openCallCard(token: string, now = Date.now()): { from: string; to: string } | null {
  try {
    const raw = Buffer.from(String(token || ''), 'base64url')
    if (raw.length < 29) return null
    const d = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12))
    d.setAuthTag(raw.subarray(12, 28))
    const o = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'))
    if (typeof o?.f !== 'string' || typeof o?.t !== 'string' || typeof o?.x !== 'number' || o.x < now) return null
    return { from: o.f, to: o.t }
  } catch { return null }
}

