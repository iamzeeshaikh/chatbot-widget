// A bot draft nobody sent: the rules, pure (no database), so the cron, the
// Pending drafts view, the Tasks list and the tests share one copy.
//
// Owner, 16 Dec 2026: "if a CSR forgets a bot draft (first reply or follow-up),
// there must be a reminder and the team lead must see it as pending."
//
//  - A draft still pending 24 hours after the bot wrote it re-alerts whoever
//    OWNS the lead at that moment (push "Draft waiting 24h — send it"), and
//    again at 48 hours. Never more than one alert per draft in any 24 hours:
//    a draft first seen at 60 hours (cron down, lead only just given an owner)
//    gets the 48h alert alone, not both at once.
//  - An unowned lead is skipped WITHOUT a ledger row, so the alert goes to
//    the owner the moment somebody takes the lead.
//  - Drafts older than DRAFT_ALERT_MAX_AGE_H get no push (a backlog must not
//    ring a phone dozens of times on one run); they stay in the view.
//
// Ported from WizPack (lib/draftwaitcore.ts, 2026-12-18) for ZeeOps packaging
// and ZeeDesk. ZeeOps drafts are the first reply and replies only (its
// follow-ups are sent by the bot itself), so the follow-up hold is not here.

import type { BotDraft } from './botdraft'

export const DRAFT_WAIT_FIRST_H = 24
export const DRAFT_WAIT_SECOND_H = 48
export const DRAFT_ALERT_MAX_AGE_H = 7 * 24
/** At most one alert per draft in this window. */
export const DRAFT_ALERT_GAP_MS = 24 * 3600 * 1000

/** Ledger key in the reminder ledger (lib/reminders.ts LEDGER_SESSION). */
export function draftWaitKey(draftId: string, stage: 1 | 2): string {
  return `draftwait:${draftId}:${stage === 1 ? DRAFT_WAIT_FIRST_H : DRAFT_WAIT_SECOND_H}`
}

/** 0 = under 24h, 1 = 24-48h, 2 = 48h and over. */
export function draftWaitStage(atIso: string, now: Date): 0 | 1 | 2 {
  const at = Date.parse(atIso)
  if (!Number.isFinite(at)) return 0
  const h = (now.getTime() - at) / 3600_000
  return h >= DRAFT_WAIT_SECOND_H ? 2 : h >= DRAFT_WAIT_FIRST_H ? 1 : 0
}

export function draftAgeHours(atIso: string, now: Date): number {
  const at = Date.parse(atIso)
  return Number.isFinite(at) ? Math.max(0, Math.floor((now.getTime() - at) / 3600_000)) : 0
}

export type DraftAlertDecision =
  | { action: 'send'; stage: 1 | 2; key: string; to: string }
  | { action: 'skip'; why: 'young' | 'unowned' | 'stale' | 'done' | 'gap' }

/**
 * What one pending draft owes now. `claimed` holds the ledger keys already
 * written; `lastAlertAt` is the newest alert for this draft (any stage).
 */
export function decideDraftAlert(o: {
  draftId: string; at: string; owner: string | null | undefined; now: Date
  claimed: Set<string>; lastAlertAt?: number | null
}): DraftAlertDecision {
  const stage = draftWaitStage(o.at, o.now)
  if (stage === 0) return { action: 'skip', why: 'young' }
  const key = draftWaitKey(o.draftId, stage)
  if (o.claimed.has(key)) return { action: 'skip', why: 'done' }
  if ((o.now.getTime() - Date.parse(o.at)) / 3600_000 >= DRAFT_ALERT_MAX_AGE_H) return { action: 'skip', why: 'stale' }
  const to = String(o.owner ?? '').trim().toLowerCase()
  if (!to) return { action: 'skip', why: 'unowned' }
  if (o.lastAlertAt && o.now.getTime() - o.lastAlertAt < DRAFT_ALERT_GAP_MS) return { action: 'skip', why: 'gap' }
  return { action: 'send', stage, key, to }
}

/** "First reply" or "Reply". */
export function draftKindLabel(d: Pick<BotDraft, 'step'>): string {
  return d.step === 'first' ? 'First reply' : 'Reply'
}

export function draftAlertCopy(stage: 1 | 2, o: { who: string; site: string; kind: string }): { title: string; body: string } {
  const h = stage === 1 ? DRAFT_WAIT_FIRST_H : DRAFT_WAIT_SECOND_H
  return {
    title: `Draft waiting ${h}h — send it`,
    body: `${o.who}${o.site ? ` (${o.site})` : ''}: the bot's ${o.kind.toLowerCase()} draft has not been sent for ${h} hours. Open the lead, check it and press Send.`,
  }
}

// ── The bot's "Review and send" task that belongs to a draft ───────────────
// The titles lib/quotebot.ts gives the task that goes with a draft.
const DRAFT_TASK_TITLE = /^Review and send the (first reply|reply) /i

export function isDraftTaskTitle(title: string, createdBy: string): boolean {
  return createdBy === 'zeeops-bot' && DRAFT_TASK_TITLE.test(title)
}

/** Which draft step a bot draft task belongs to (null: not a draft task). */
export function draftTaskStep(title: string, createdBy: string): 'first' | 'reply' | null {
  if (!isDraftTaskTitle(title, createdBy)) return null
  return /^Review and send the first reply/i.test(title) ? 'first' : 'reply'
}

// ── Who sees a pending draft in the view ────────────────────────────────────
/** admin: all (unowned too); team lead: owners in their team; anyone else: their own. */
export function draftVisible(owner: string | null | undefined, v: { admin: boolean; owners: Set<string> }): boolean {
  if (v.admin) return true
  const o = String(owner ?? '').trim().toLowerCase()
  return !!o && v.owners.has(o)
}
