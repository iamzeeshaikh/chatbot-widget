// The keypad on a live call (app/components/Softphone.tsx), the part with no
// React in it so `npm run test:dtmf` runs exactly what ships.
//
// 17 Dec 2026: a call from the dialer reached a menu ("press 1 for sales") and
// the agent had no way to press anything: the on-call box had Mute and Hang up
// only. The Twilio Voice SDK sends a tone on the live call with
// `call.sendDigits('1')` and plays the matching key sound in the agent's own
// ear itself, so nothing here makes a sound of its own.

/** The twelve keys, in the order a phone lays them out. */
export const DTMF_KEYS: readonly (readonly [key: string, letters: string])[] = [
  ['1', ''], ['2', 'ABC'], ['3', 'DEF'],
  ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'],
  ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ'],
  ['*', ''], ['0', ''], ['#', ''],
]

const VALID = /^[0-9*#]$/

/** One key a phone keypad has, or null. */
export function dtmfDigit(v: unknown): string | null {
  const s = typeof v === 'string' ? v : ''
  return VALID.test(s) ? s : null
}

/** What a keyboard event's target looks like, as much as the rule needs. */
export interface KeyTarget { tagName?: string; isContentEditable?: boolean; type?: string; getAttribute?: (n: string) => string | null }

/** Is the agent typing somewhere? A digit typed into a reply, a note, a search
 *  box or the dial pad's number field must never become a tone on the call. */
export function isTypingTarget(t: KeyTarget | null | undefined): boolean {
  if (!t) return false
  const tag = String(t.tagName ?? '').toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') {
    // A checkbox or a button is not a place to type.
    const type = String(t.type ?? 'text').toLowerCase()
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file', 'color', 'image'].includes(type)
  }
  if (t.isContentEditable) return true
  const role = t.getAttribute?.('role') ?? ''
  return role === 'textbox' || role === 'combobox' || role === 'searchbox'
}

/** What a keydown is, as much as the rule needs. */
export interface KeyPress { key?: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; repeat?: boolean; isComposing?: boolean; target?: unknown }

/**
 * The tone a key press means while the keypad is open, or null. Shift is
 * allowed (that is how * and # are typed); a shortcut (Ctrl / Cmd / Alt), a key
 * held down, and any key pressed while typing in a field are not tones.
 */
export function dtmfFromKey(e: KeyPress, keypadOpen: boolean): string | null {
  if (!keypadOpen) return null
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing) return null
  if (isTypingTarget(e.target as KeyTarget | null)) return null
  return dtmfDigit(e.key)
}

/** The live call, as much of it as a tone needs (Twilio Voice SDK `Call`). */
export interface DtmfCall { sendDigits(digits: string): void }

/**
 * Send one tone on the live call. Returns '' when it went, else the sentence to
 * show: there is no call, the key is not a keypad key, or the SDK refused (the
 * audio path is not up yet).
 */
export function sendDtmf(call: DtmfCall | null | undefined, key: unknown): string {
  const d = dtmfDigit(key)
  if (!d) return 'That is not a keypad key.'
  if (!call) return 'There is no call to send it on.'
  try {
    call.sendDigits(d)
    return ''
  } catch (e) {
    const m = e instanceof Error ? e.message : ''
    return m ? `That key could not be sent: ${m}` : 'That key could not be sent. Wait until the call is connected and press it again.'
  }
}

/** What the box shows of the keys pressed: the last 24, oldest first. */
export function dtmfTrail(prev: string, key: string): string {
  return (prev + key).slice(-24)
}
