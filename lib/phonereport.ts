'use client'

// What this tab's phone can do, told to the server (packaging + ZeeDesk,
// ported from WizPack 22 Dec 2026): whether the softphone is connected, whether
// the microphone is blocked and whether call alerts may show
// (lib/callready.ts). Sent by the softphone when its state changes and once a
// minute while it has a phone (POST /api/calls/phone), so the ring list can skip
// a computer that cannot ring and the team can see who cannot receive a call.
// A tab with no phone, or one still connecting, sends nothing.

import { softphoneHealth } from './softphonebus'
import type { AlertState, MicState, PhoneReport } from './callready'

export async function micState(): Promise<MicState> {
  try {
    const p = await navigator.permissions.query({ name: 'microphone' as PermissionName })
    return p.state === 'granted' || p.state === 'denied' || p.state === 'prompt' ? p.state : 'unknown'
  } catch { return 'unknown' }
}

export function alertState(): AlertState {
  try {
    if (typeof Notification === 'undefined') return 'unsupported'
    const p = Notification.permission
    return p === 'granted' || p === 'denied' ? p : 'default'
  } catch { return 'unsupported' }
}

export async function phoneReport(): Promise<PhoneReport | null> {
  const h = softphoneHealth()
  if (h.s !== 'ok' && h.s !== 'off') return null
  return { s: h.s, why: h.s === 'off' ? h.why : '', mic: await micState(), notif: alertState() }
}

/** One report. Never throws: a failed one is simply followed by the next. */
export async function sendPhoneReport(): Promise<void> {
  try {
    const phone = await phoneReport()
    if (!phone) return
    await fetch('/api/calls/phone', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone }), keepalive: true })
  } catch { /* the next report tries again */ }
}
