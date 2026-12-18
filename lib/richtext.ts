// The formatted half of an email: a small, closed set of HTML we are willing
// to send, and the plain-text version that travels beside it.
//
// WHY A WHITELIST AND NOT A LIBRARY: this HTML is written by our own agents,
// but it is stored and then RENDERED BACK into the dashboard's timeline. That
// makes it the same class of input as anything else a person types into a
// field somebody else will read — a pasted `<img onerror=…>` from a website
// would run in the next agent's browser. Everything not on the list below is
// dropped, attributes included, so there is nothing to get wrong later.
//
// The plain-text version is not optional politeness. A mail client that cannot
// or will not show HTML falls back to text/plain, and if that part is missing
// or empty the recipient gets a blank email.

import { cleanBlockStyle, cleanCellStyle, cleanColor, cleanCount, cleanFontFamily, cleanTableStyle, cleanTextStyle, fontTagSize, textStyleCss, type TextStyle } from './richformat'

const ALLOWED = new Set([
  'b', 'strong', 'i', 'em', 'u', 's', 'a', 'ul', 'ol', 'li', 'p', 'br', 'div', 'span', 'blockquote',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
])
// Written as another tag: a struck-through word is one <s>, a table foot is a
// body, and a heading is a bold line (a mail client's own heading sizes and
// margins are not ours to send).
const SAME_AS: Record<string, string> = { strike: 's', del: 's', tfoot: 'tbody' }
const HEADING = /^h[1-6]$/

/** Strip everything we are not prepared to send or re-render. */
export function sanitizeHtml(input: string): string {
  // \u0000 is reserved below for the tags this function emits.
  let html = String(input ?? '').replace(/\u0000/g, '')
  // Whole elements whose CONTENT is dangerous, not just their tags — removing
  // `<script>` alone would leave the code behind as text and then re-run it
  // the moment something re-wrapped it.
  html = html.replace(/<(script|style|iframe|object|embed|link|meta)\b[\s\S]*?<\/\1>/gi, '')
  html = html.replace(/<(script|style|iframe|object|embed|link|meta)\b[^>]*\/?>/gi, '')

  // Every tag we keep is swapped for a placeholder, and whatever `<` or `>` is
  // left afterwards is escaped. Stripping alone is not enough: removing an
  // inner tag can assemble a new one out of its neighbours —
  // `<<x>img onerror=…>` loses `<x>` and becomes `<img onerror=…>` — so the
  // only markup that survives is markup this function wrote itself.
  const kept: string[] = []
  const keep = (tag: string) => `\u0000${kept.push(tag) - 1}\u0000`
  // Font, size, colour and highlight (lib/richformat.ts) are kept on a <span>.
  // A line keeps its alignment, and a table keeps its borders, widths, padding
  // and cell colours (19 Dec 2026: a quote template pasted from Gmail is a few
  // small tables, and it must arrive as it was copied). Every value is rebuilt
  // by lib/richformat.ts; no class, id or other attribute is ever kept.
  const attr = (attrs: string, name: string) => {
    const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs)
    return m ? (m[1] ?? m[2] ?? m[3] ?? '') : ''
  }
  const span = (css: string) => keep(css ? `<span style="${css}">` : '<span>')
  const styled = (tag: string, css: string, extra = '') => keep(`<${tag}${extra}${css ? ` style="${css}"` : ''}>`)
  const num = (attrs: string, name: string, min: number, max: number) => { const n = cleanCount(attr(attrs, name), min, max); return n === null ? '' : ` ${name}="${n}"` }
  html = html.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (whole, rawTag: string, attrs: string) => {
    const low = rawTag.toLowerCase()
    const tag = SAME_AS[low] ?? low
    const closing = whole.startsWith('</')
    if (HEADING.test(tag)) return closing ? keep('</b>') + keep('</div>') : keep('<div>') + keep('<b>')
    // <font> is what an older browser writes for a colour, a font or a size.
    // It is never sent: it becomes the same <span> the editor writes itself.
    if (tag === 'font') {
      if (closing) return keep('</span>')
      const st: TextStyle = {}
      const color = cleanColor(attr(attrs, 'color')); if (color) st.color = color
      const family = cleanFontFamily(attr(attrs, 'face')); if (family) st.family = family
      const size = fontTagSize(attr(attrs, 'size')); if (size) st.size = size
      return span(textStyleCss(st))
    }
    if (!ALLOWED.has(tag)) return ''
    if (closing) return keep(`</${tag}>`)
    if (tag === 'span') return span(cleanTextStyle(attr(attrs, 'style')))
    if (tag === 'div' || tag === 'p' || tag === 'li') return styled(tag, cleanBlockStyle(attr(attrs, 'style'), attr(attrs, 'align')))
    if (tag === 'table') {
      return styled('table', cleanTableStyle(attr(attrs, 'style'), { width: attr(attrs, 'width'), bgcolor: attr(attrs, 'bgcolor') }),
        num(attrs, 'border', 0, 8) + num(attrs, 'cellpadding', 0, 40) + num(attrs, 'cellspacing', 0, 40))
    }
    if (tag === 'td' || tag === 'th') {
      return styled(tag, cleanCellStyle(attr(attrs, 'style'), { width: attr(attrs, 'width'), align: attr(attrs, 'align'), valign: attr(attrs, 'valign'), bgcolor: attr(attrs, 'bgcolor') }),
        num(attrs, 'colspan', 1, 50) + num(attrs, 'rowspan', 1, 200))
    }
    if (tag === 'a') {
      // Only http(s) and mailto. `javascript:` in an href is the oldest trick
      // there is, and a relative link in an email goes nowhere anyway.
      const m = /href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs)
      const href = (m?.[2] ?? m?.[3] ?? m?.[4] ?? '').trim()
      if (!/^(https?:\/\/|mailto:)/i.test(href)) return keep('<a>')
      const safe = href.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      return keep(`<a href="${safe}" target="_blank" rel="noopener noreferrer">`)
    }
    // Everything else keeps the tag and loses every attribute — no style, no
    // class, no event handler, nothing to audit. (A <span>, a line and a table
    // keep the few properties above, rebuilt from their parsed values.)
    return keep(`<${tag}>`)
  })
  return html
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\u0000(\d+)\u0000/g, (_, i: string) => kept[Number(i)] ?? '')
}

// ── the sports dashboard's sanitiser ────────────────────────────────────────
const BASIC_ALLOWED = new Set([
  'b', 'strong', 'i', 'em', 'u', 'a', 'ul', 'ol', 'li', 'p', 'br', 'div', 'span', 'blockquote',
])

/** The sanitiser as it was before tables and colours were kept: the short tag
 *  list, and no attribute on anything but a link. The sports dashboard still
 *  sends and shows its emails through this one, so nothing there changed. */
export function sanitizeHtmlBasic(input: string): string {
  // \u0000 is reserved below for the tags this function emits.
  let html = String(input ?? '').replace(/\u0000/g, '')
  // Whole elements whose CONTENT is dangerous, not just their tags — removing
  // `<script>` alone would leave the code behind as text and then re-run it
  // the moment something re-wrapped it.
  html = html.replace(/<(script|style|iframe|object|embed|link|meta)\b[\s\S]*?<\/\1>/gi, '')
  html = html.replace(/<(script|style|iframe|object|embed|link|meta)\b[^>]*\/?>/gi, '')

  // Every tag we keep is swapped for a placeholder, and whatever `<` or `>` is
  // left afterwards is escaped. Stripping alone is not enough: removing an
  // inner tag can assemble a new one out of its neighbours —
  // `<<x>img onerror=…>` loses `<x>` and becomes `<img onerror=…>` — so the
  // only markup that survives is markup this function wrote itself.
  const kept: string[] = []
  const keep = (tag: string) => `\u0000${kept.push(tag) - 1}\u0000`
  html = html.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (whole, rawTag: string, attrs: string) => {
    const tag = rawTag.toLowerCase()
    if (!BASIC_ALLOWED.has(tag)) return ''
    if (whole.startsWith('</')) return keep(`</${tag}>`)
    if (tag === 'a') {
      // Only http(s) and mailto. `javascript:` in an href is the oldest trick
      // there is, and a relative link in an email goes nowhere anyway.
      const m = /href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs)
      const href = (m?.[2] ?? m?.[3] ?? m?.[4] ?? '').trim()
      if (!/^(https?:\/\/|mailto:)/i.test(href)) return keep('<a>')
      const safe = href.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      return keep(`<a href="${safe}" target="_blank" rel="noopener noreferrer">`)
    }
    // Everything else keeps the tag and loses every attribute — no style, no
    // class, no event handler, nothing to audit.
    return keep(`<${tag}>`)
  })
  return html
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\u0000(\d+)\u0000/g, (_, i: string) => kept[Number(i)] ?? '')
}

const plainOf = (cell: string) => cell
  .replace(/<\s*br\s*\/?>/gi, ' ').replace(/<\/\s*(p|div|li)\s*>/gi, ' ').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim()
const shown = (t: string) => t.replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").length

/** Every table as lines of text, one per row, the columns padded to line up:
 *      Quantity | Price | Unit Price
 *      100      | £350  | £3.50
 *  Innermost first, so a table inside a cell is already text when its cell is
 *  read. A one-column table is just its lines. */
export function tablesToText(html: string): string {
  let out = String(html ?? '')
  const one = /<table\b[^>]*>((?:(?!<table\b)[\s\S])*?)<\/table\s*>/i
  for (let guard = 0; guard < 200 && one.test(out); guard++) {
    out = out.replace(one, (_, inner: string) => {
      const rows = [...inner.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<tr\b|<\/tr\s*>|$)/gi)]
        .map((r) => [...r[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)(?=<t[dh]\b|<\/t[dh]\s*>|$)/gi)].map((c) => plainOf(c[1])))
        .filter((r) => r.some((c) => c))
      if (!rows.length) return ''
      const cols = Math.max(...rows.map((r) => r.length))
      // A row that spans columns (a note under the prices) does not set their width.
      const width = Array.from({ length: cols }, (_, i) => Math.min(40, Math.max(0, ...rows.filter((r) => r.length === cols).map((r) => shown(r[i] ?? '')))))
      const lines = rows.map((r) => r.map((c, i) => (i < r.length - 1 ? c + ' '.repeat(Math.max(0, width[i] - shown(c))) : c)).join(' | ').trimEnd())
      return `<div>${lines.join('</div><div>')}</div>`
    })
  }
  // A table tag left without its pair is dropped; its cells still end a line.
  return out.replace(/<\/?(table|thead|tbody|tfoot)\b[^>]*>/gi, '').replace(/<\/\s*tr\s*>/gi, '</div>').replace(/<\/\s*t[dh]\s*>/gi, ' ')
}

/** The text/plain twin of a formatted body. */
export function htmlToPlain(html: string): string {
  return tablesToText(html)
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|blockquote)\s*>/gi, '\n')
    .replace(/<\s*li\b[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Plain text as HTML, for the reverse direction — a body typed with no
 *  formatting still has to arrive as a readable HTML part. */
export function plainToHtml(text: string): string {
  const esc = String(text ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return esc.split('\n').map((l) => l || '<br>').join('<br>')
}
