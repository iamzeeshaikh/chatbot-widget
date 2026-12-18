// Which pending bot drafts are withdrawn (lib/draftretire.ts withdrawPendingDrafts).
// Pure, so `npm run test:draftwithdraw` runs it.
import type { BotDraft } from './botdraft'

export function withdrawable(drafts: BotDraft[], opts: { before?: string; keepInbound?: string } = {}): BotDraft[] {
  const cut = opts.before ? new Date(opts.before).getTime() : NaN
  return drafts.filter((d) => {
    if (d.status !== 'pending') return false
    if (opts.keepInbound && d.inboundId === opts.keepInbound) return false
    if (!Number.isNaN(cut) && !(new Date(d.at).getTime() < cut)) return false
    return true
  })
}
