// The keypad on a live call (lib/dtmf.ts). Run: npm run test:dtmf
import { DTMF_KEYS, dtmfDigit, dtmfFromKey, isTypingTarget, sendDtmf, dtmfTrail } from '../lib/dtmf.ts'

let fail = 0, pass = 0
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) { fail++; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`) } else pass++
}

// ── the keys ──
eq('twelve keys', DTMF_KEYS.map(([k]) => k).join(''), '123456789*0#')
for (const k of '0123456789*#') eq(`digit ${k}`, dtmfDigit(k), k)
for (const k of ['a', 'A', '+', ' ', '', '12', 'w', 'Enter', 'Backspace', 'D', '١']) eq(`not a key ${JSON.stringify(k)}`, dtmfDigit(k), null)
eq('not a string', dtmfDigit(1), null)

// ── a mocked live call: exactly what the Twilio SDK is handed ──
{
  const sent: string[] = []
  const call = { sendDigits: (d: string) => { if (/[^0-9*#w]/.test(d)) throw new Error('Illegal character passed into sendDigits'); sent.push(d) } }
  for (const k of '123456789*0#') eq(`send ${k}`, sendDtmf(call, k), '')
  eq('each key is one sendDigits call, in order', sent, '123456789*0#'.split(''))
  eq('a letter never reaches the call', sendDtmf(call, 'a'), 'That is not a keypad key.')
  eq('two digits at once never reach the call', sendDtmf(call, '12'), 'That is not a keypad key.')
  eq('nothing extra was sent', sent.length, 12)
  eq('no call', sendDtmf(null, '1'), 'There is no call to send it on.')
  const dead = { sendDigits: () => { throw new Error('no media') } }
  eq('the SDK refusing is said, not thrown', sendDtmf(dead, '1'), 'That key could not be sent: no media')
  const mute = { sendDigits: () => { throw 'x' } }
  eq('a refusal with no message', sendDtmf(mute, '1'), 'That key could not be sent. Wait until the call is connected and press it again.')
}

// ── the keyboard ──
const body = { tagName: 'BODY' }
const btn = { tagName: 'BUTTON' }
eq('1 on the page', dtmfFromKey({ key: '1', target: body }, true), '1')
eq('# with shift', dtmfFromKey({ key: '#', target: body }, true), '#')
eq('* with shift', dtmfFromKey({ key: '*', target: btn }, true), '*')
eq('numpad 5 (key is "5")', dtmfFromKey({ key: '5', target: body }, true), '5')
eq('keypad closed', dtmfFromKey({ key: '1', target: body }, false), null)
eq('a letter', dtmfFromKey({ key: 'm', target: body }, true), null)
eq('Ctrl+1', dtmfFromKey({ key: '1', ctrlKey: true, target: body }, true), null)
eq('Cmd+1', dtmfFromKey({ key: '1', metaKey: true, target: body }, true), null)
eq('Alt+1', dtmfFromKey({ key: '1', altKey: true, target: body }, true), null)
eq('a held key sends once', dtmfFromKey({ key: '1', repeat: true, target: body }, true), null)
eq('composing', dtmfFromKey({ key: '1', isComposing: true, target: body }, true), null)
eq('no target', dtmfFromKey({ key: '7' }, true), '7')

// never while typing
eq('in a textarea', dtmfFromKey({ key: '1', target: { tagName: 'TEXTAREA' } }, true), null)
eq('in a text input', dtmfFromKey({ key: '1', target: { tagName: 'INPUT', type: 'text' } }, true), null)
eq('in an input with no type', dtmfFromKey({ key: '1', target: { tagName: 'INPUT' } }, true), null)
eq('in a tel input (the dial pad)', dtmfFromKey({ key: '1', target: { tagName: 'INPUT', type: 'tel' } }, true), null)
eq('in a search input', dtmfFromKey({ key: '1', target: { tagName: 'input', type: 'search' } }, true), null)
eq('in a number input', dtmfFromKey({ key: '1', target: { tagName: 'INPUT', type: 'number' } }, true), null)
eq('in a select', dtmfFromKey({ key: '1', target: { tagName: 'SELECT' } }, true), null)
eq('in the formatted email box', dtmfFromKey({ key: '1', target: { tagName: 'DIV', isContentEditable: true } }, true), null)
eq('in a role=textbox', dtmfFromKey({ key: '1', target: { tagName: 'DIV', getAttribute: (n: string) => (n === 'role' ? 'textbox' : null) } }, true), null)
eq('on a checkbox it is a tone', dtmfFromKey({ key: '1', target: { tagName: 'INPUT', type: 'checkbox' } }, true), '1')
eq('typing target: null', isTypingTarget(null), false)
eq('typing target: a link', isTypingTarget({ tagName: 'A' }), false)

// ── the trail ──
eq('trail', dtmfTrail('12', '#'), '12#')
eq('trail keeps the last 24', dtmfTrail('1'.repeat(24), '2'), '1'.repeat(23) + '2')

console.log(`dtmf: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
