// The assistant's draft, in and out of the formatted editor.
//
// The draft is stored as plain text (lib/botdraft.ts). Since 1 Dec 2026 the
// agent can format it and attach files before sending, so the text has to
// become HTML the editor can show, and the edited HTML has to become the
// plain text that travels beside it and is stored back on the draft.
//
// Two rules decide the shapes here:
//
//   • The editor gets one <div> per line and <div><br></div> for a blank
//     line. That is what a contenteditable box writes itself when somebody
//     presses Enter, so typed lines and loaded lines look the same, and
//     lib/richtext.ts turns it back into the text it came from.
//   • A list keeps its markers in the text half ("- item", "1. item"), which
//     is how the assistant wrote them. lib/botlearn.ts compares the first and
//     the sent text to see what an agent CHANGED; a draft that was only made
//     bold must not read as rewritten.
//
// Pure, no server imports: both front ends and the send route use it.

import { htmlToPlain } from './richtext'

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const BULLET = /^\s*[-•*]\s+(.*)$/
const NUMBERED = /^\s*\d{1,2}[.)]\s+(.*)$/

/** The stored draft text as editor HTML: lines, blank lines and lists. */
export function draftTextToHtml(text: string): string {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length;) {
    const re = BULLET.test(lines[i]) ? BULLET : NUMBERED.test(lines[i]) ? NUMBERED : null
    if (re) {
      const items: string[] = []
      while (i < lines.length && re.test(lines[i])) { items.push(`<li>${esc(re.exec(lines[i])![1])}</li>`); i++ }
      out.push(re === BULLET ? `<ul>${items.join('')}</ul>` : `<ol>${items.join('')}</ol>`)
      continue
    }
    out.push(lines[i].trim() ? `<div>${esc(lines[i])}</div>` : '<div><br></div>')
    i++
  }
  return out.join('')
}

/** The plain-text twin of an edited draft, lists keeping their markers. */
export function draftHtmlToText(html: string): string {
  let h = String(html ?? '')
  h = h.replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (_m, inner: string) => {
    let n = 0
    return inner.replace(/<li\b[^>]*>/gi, () => `<div>${++n}. `).replace(/<\/li>/gi, '</div>')
  })
  h = h.replace(/<ul\b[^>]*>([\s\S]*?)<\/ul>/gi, (_m, inner: string) =>
    inner.replace(/<li\b[^>]*>/gi, '<div>- ').replace(/<\/li>/gi, '</div>'))
  return htmlToPlain(h)
}

/** Did the agent use any formatting, as opposed to only changing words? */
export function hasFormatting(html: string): boolean {
  return /<(b|strong|i|em|u|s|a|table)\b|<(span|div|p|li)\s+style=|<font\b/i.test(String(html ?? ''))
}
