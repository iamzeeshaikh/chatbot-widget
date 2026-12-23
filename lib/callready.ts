// Can this person's computer ring for a call right now? The pure rules
// (packaging + ZeeDesk, ported from WizPack 22 Dec 2026). Shared by the
// softphone's own banner (app/components/Softphone.tsx), the phone report each
// tab sends (/api/calls/phone, lib/phonepresence.ts), the ring list of an
// incoming call (app/api/twilio/voice/incoming: a computer that says its phone
// is off is skipped) and the "Who can receive calls" page (/calls/ready).
// `npm run test:callready`.
//
// WHY: a call rings only inside an open dashboard tab whose phone is connected.
// Until now nothing said so when it was not: a phone that failed to connect
// showed one small line (or nothing), nobody else could see it, and the ring
// list kept handing one of its eight browser legs to a computer that could not
// ring.

/** Two and a half minutes: the same "online" window the duty heartbeat uses. */
export const PHONE_ONLINE_MS = 2.5 * 60 * 1000
/** Twilio's one <Dial> takes at most this many browser legs here (incoming route). */
export const MAX_RING_LEGS = 8

export type MicState = 'granted' | 'denied' | 'prompt' | 'unknown'
export type AlertState = 'granted' | 'denied' | 'default' | 'unsupported'
/** Why the phone is off, as the browser reports it. */
export type PhoneWhy = 'connect' | 'lost' | 'line' | ''

/** What one tab says about its phone. */
export interface PhoneReport { s: 'ok' | 'off'; why: PhoneWhy; mic: MicState; notif: AlertState }

/** What is kept per member (epoch ms; 0 = never). */
export interface BeatPhone { ok: number; off: number; why: PhoneWhy; mic: MicState; notif: AlertState }

const MIC: MicState[] = ['granted', 'denied', 'prompt', 'unknown']
const ALERT: AlertState[] = ['granted', 'denied', 'default', 'unsupported']
const WHY: PhoneWhy[] = ['connect', 'lost', 'line', '']
const one = <T extends string>(list: T[], v: unknown, d: T): T => (list.includes(v as T) ? (v as T) : d)

/** A tab's report as it may be stored, or null when it is not one. */
export function cleanPhoneReport(raw: unknown): PhoneReport | null {
  const r = (raw ?? null) as Record<string, unknown> | null
  if (!r || typeof r !== 'object' || (r.s !== 'ok' && r.s !== 'off')) return null
  return { s: r.s, why: r.s === 'off' ? one(WHY, r.why, '') : '', mic: one(MIC, r.mic, 'unknown'), notif: one(ALERT, r.notif, 'unsupported') }
}

/** The stored state (`ph`), or null. */
export function parseBeatPhone(raw: unknown): BeatPhone | null {
  const r = (raw ?? null) as Record<string, unknown> | null
  if (!r || typeof r !== 'object') return null
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)
  const ok = n(r.ok), off = n(r.off)
  if (!ok && !off) return null
  return { ok, off, why: one(WHY, r.why, ''), mic: one(MIC, r.mic, 'unknown'), notif: one(ALERT, r.notif, 'unsupported') }
}

/**
 * One more report folded into the stored state. Two tabs of one person write
 * the same row, so a working tab and a broken tab each keep their own time:
 * `ok` = the last time any tab said its phone works, `off` = the last time any
 * tab said it does not.
 */
export function mergeBeatPhone(prev: BeatPhone | null, report: PhoneReport, nowMs: number): BeatPhone {
  const base: BeatPhone = prev ?? { ok: 0, off: 0, why: '', mic: 'unknown', notif: 'unsupported' }
  if (report.s === 'ok') return { ...base, ok: nowMs, mic: report.mic, notif: report.notif }
  return { ...base, off: nowMs, why: report.why, mic: report.mic, notif: report.notif }
}

const recent = (ms: number, nowMs: number) => ms > 0 && nowMs - ms < PHONE_ONLINE_MS

/** Has any tab of this person said "my phone works" inside the online window? */
export function phoneIsOk(ph: BeatPhone | null | undefined, nowMs: number): boolean {
  return !!ph && recent(ph.ok, nowMs)
}

/**
 * The person's computer has said its phone is off, and no tab of theirs has
 * said it works inside the online window. Only this is "off": no report at all
 * (a tab from before this change) is unknown and rings as before.
 */
export function phoneIsOff(ph: BeatPhone | null | undefined, nowMs: number): boolean {
  return !!ph && recent(ph.off, nowMs) && !recent(ph.ok, nowMs)
}

// ── The banner on the person's own screen ────────────────────────────────────

export interface DeviceState {
  /** 'starting' = still connecting after the page opened (no banner yet). */
  phone: 'ok' | 'off' | 'starting'
  why: PhoneWhy
  mic: MicState
  notif: AlertState
}
export interface DeviceProblem {
  /** red = calls cannot be taken here; amber = they ring, but can be missed. */
  level: 'red' | 'amber'
  code: 'phone' | 'mic' | 'alerts' | 'alerts_blocked'
  title: string
  /** The one step that fixes it. */
  step: string
  action: 'reload' | 'alerts' | null
}

/** What is wrong with calls on this computer, worst first; null = nothing. */
export function deviceProblem(d: DeviceState): DeviceProblem | null {
  if (d.phone === 'starting') return null
  if (d.phone === 'off') {
    return {
      level: 'red', code: 'phone', title: 'Calls are off on this computer', action: 'reload',
      step: d.why === 'line'
        ? 'This tab could not get a phone line. Reload the page; if this stays, tell your team lead.'
        : 'The phone in this tab is not connected, so no call will ring here. Reload the page; if this stays, check your internet connection.',
    }
  }
  if (d.mic === 'denied') {
    return {
      level: 'red', code: 'mic', title: 'You cannot answer calls on this computer', action: null,
      step: 'The microphone is blocked for this site. Click the padlock beside the address, set Microphone to Allow, then reload the page.',
    }
  }
  if (d.notif === 'default') {
    return {
      level: 'amber', code: 'alerts', title: 'Call alerts are off on this computer', action: 'alerts',
      step: 'A call shows only inside this tab, so you miss it while you work in another tab or window. Turn on alerts to see it on top of everything.',
    }
  }
  if (d.notif === 'denied') {
    return {
      level: 'amber', code: 'alerts_blocked', title: 'Call alerts are blocked on this computer', action: null,
      step: 'A call shows only inside this tab. Click the padlock beside the address, set Notifications to Allow, then reload the page.',
    }
  }
  return null
}

// ── The "Who can receive calls" list ─────────────────────────────────────────

export type ReadyKind = 'ready' | 'phone_off' | 'mic_blocked' | 'unknown' | 'closed'

export interface ReadyInput {
  /** The last sign of an open tab: the duty heartbeat or a phone report (epoch ms; 0 = none). */
  lastSeenMs: number
  phone: BeatPhone | null
}
export interface Readiness {
  kind: ReadyKind
  /** Can a call ring on a computer of theirs at this moment? null = not known. */
  canRing: boolean | null
  label: string
  /** What is wrong and the one step, in words for the team lead. */
  detail: string
}

/** Can this person receive a call right now, and if not, why. */
export function readiness(m: ReadyInput, nowMs: number): Readiness {
  if (!(m.lastSeenMs > 0 && nowMs - m.lastSeenMs < PHONE_ONLINE_MS)) {
    return {
      kind: 'closed', canRing: false, label: 'Dashboard not open',
      detail: m.lastSeenMs > 0 ? 'No open dashboard tab has answered for over 2 minutes (closed, asleep or offline). Calls ring only in an open tab.' : 'The dashboard is not open on any computer of theirs.',
    }
  }
  if (phoneIsOff(m.phone, nowMs)) {
    return {
      kind: 'phone_off', canRing: false, label: 'Phone off',
      detail: m.phone?.why === 'line' ? 'Their tab could not get a phone line. They reload the page.' : 'The phone in their tab is not connected. They reload the page and check their internet.',
    }
  }
  if (!phoneIsOk(m.phone, nowMs)) {
    return { kind: 'unknown', canRing: null, label: 'Not checked yet', detail: 'Older tab: its phone is checked once they reload the page.' }
  }
  if (m.phone?.mic === 'denied') {
    return { kind: 'mic_blocked', canRing: false, label: 'Microphone blocked', detail: 'A call rings but they cannot answer it. Padlock beside the address, Microphone, Allow, then reload.' }
  }
  return { kind: 'ready', canRing: true, label: 'Ready', detail: '' }
}

/** The "Call alerts" column: does a call show on top of other windows? */
export function alertsLabel(ph: BeatPhone | null | undefined, nowMs: number): string {
  if (!ph || (!phoneIsOk(ph, nowMs) && !phoneIsOff(ph, nowMs))) return 'Not known'
  if (ph.notif === 'granted') return 'On'
  if (ph.notif === 'denied') return 'Blocked in the browser'
  if (ph.notif === 'default') return 'Off (not turned on yet)'
  return 'Not available in this browser'
}

// ── Who an incoming call rings ───────────────────────────────────────────────

/**
 * The browsers an incoming call rings, packaging + ZeeDesk. The same people as
 * before (every member of the workspace whose number was dialled, in the order
 * the database returned them), except:
 *   • a computer whose phone says it is off is skipped, so its leg goes to the
 *     next person instead of ringing nothing;
 *   • the designer's jobs-only account is skipped (it has no phone at all);
 *   • people whose phone said it works in the last 2.5 minutes come first, then
 *     everybody not known either way (an older tab), so the cap of MAX_RING_LEGS
 *     is spent on computers that can ring.
 * Nobody left = an empty list: the caller goes to voicemail, as before.
 */
export function orderRingable(
  emails: string[],
  phones: Map<string, BeatPhone>,
  nowMs: number,
  opts: { skip?: (email: string) => boolean; max?: number } = {},
): string[] {
  const max = opts.max ?? MAX_RING_LEGS
  const seen = new Set<string>()
  const ok: string[] = [], unknown: string[] = []
  for (const raw of emails) {
    const e = String(raw ?? '').trim().toLowerCase()
    if (!e || seen.has(e)) continue
    seen.add(e)
    if (opts.skip?.(e)) continue
    const ph = phones.get(e)
    if (phoneIsOff(ph, nowMs)) continue
    if (phoneIsOk(ph, nowMs)) ok.push(e)
    else unknown.push(e)
  }
  return [...ok, ...unknown].slice(0, max)
}

/** Why a person is not among the browsers a new caller rings right now ('' = they are). */
export function ringWhy(email: string, rung: string[], r: Readiness, jobsOnly: boolean): string {
  if (rung.includes(email)) return ''
  if (jobsOnly) return 'Designer account: never rung'
  if (r.kind === 'phone_off') return 'Phone off, so it is skipped'
  return `One call rings at most ${MAX_RING_LEGS} browsers, and theirs was not among them (working phones go first)`
}
