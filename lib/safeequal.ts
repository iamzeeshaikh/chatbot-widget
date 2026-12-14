// Constant-time comparison for shared secrets (cron, intake, webhook verify
// tokens). `a === b` stops at the first differing character, which leaks how
// much of a guess was right through response timing. Both sides are hashed
// first so the lengths always match and the length is not leaked either.
// An empty or missing expected value never matches anything.
//
// Plain `crypto` only, no Next imports: the scratch tests load it under Node's
// type stripping.

import { createHash, timingSafeEqual } from 'crypto'

export function safeEqual(given: string | null | undefined, expected: string | null | undefined): boolean {
  if (!expected || typeof given !== 'string') return false
  const a = createHash('sha256').update(given).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

/** A request carrying CRON_SECRET, as `Authorization: Bearer …` (Vercel Cron)
 *  or `x-cron-secret: …`. False when CRON_SECRET is not set. */
export function hasCronSecret(headers: Headers): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const auth = headers.get('authorization')
  return (auth !== null && safeEqual(auth, `Bearer ${secret}`)) || safeEqual(headers.get('x-cron-secret'), secret)
}
