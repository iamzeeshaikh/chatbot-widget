// What a paste from another program becomes inside the email editor (19 Dec 2026).
//
// Team report: the team keeps ready-made quote templates in
// Gmail: a bulleted list, a heading line in white on a dark background, a few
// small tables "Quantity | Price | Unit Price" with coloured header cells and
// borders, lines highlighted yellow, green or cyan. Pasted into the email editor it all
// arrived as lines of plain text, because the editor read only text/plain.
//
// The clipboard's text/html is whatever the other program wrote: Gmail's
// wrapper divs and classes, Google Docs' "docs-internal-guid" bold wrapper,
// Word's <o:p> and conditional comments, a spreadsheet's <col> widths and
// font styles on every cell. `cleanPaste` reads it as a stream of tags and
// writes its OWN markup: only the tags and the few style values the send
// sanitiser keeps (lib/richtext.ts, lib/richformat.ts), nothing copied
// through. The editor still passes the result through that sanitiser before
// it is inserted, and the server does so again when the email is sent, so
// this file decides how a paste LOOKS, never what is allowed.
//
// Pure: no DOM, so the fixtures in scripts/pastehtml.test.ts run in Node.

import {
  FONT_FAMILIES, MAX_FONT_PX, MIN_FONT_PX, cleanBlockStyle, cleanCellStyle, cleanCount, cleanLen, cleanTableStyle, cleanWidth,
  fontTagSize, looseColor, textStyleCss, type TextStyle,
} from './richformat'

/** More than this is not a template, it is a web page: pasted as plain text. */
export const MAX_PASTE_HTML = 600_000

// ── the nearest of our five fonts ────────────────────────────────────────────
const NEAR: Record<string, number> = {
  arial: 0, helvetica: 0, 'helvetica neue': 0, 'sans-serif': 0, roboto: 0, calibri: 0, 'segoe ui': 0, 'open sans': 0, 'google sans': 0,
  'trebuchet ms': 0, 'arial narrow': 0, 'docs-calibri': 0, 'docs-roboto': 0, aptos: 0, 'system-ui': 0, lato: 0,
  georgia: 1, serif: 1, cambria: 1, garamond: 1, 'book antiqua': 1, palatino: 1, 'palatino linotype': 1, constantia: 1,
  verdana: 2, tahoma: 2, geneva: 2, 'lucida sans': 2, 'lucida grande': 2,
  'times new roman': 3, times: 3, 'times roman': 3,
  'courier new': 4, courier: 4, monospace: 4, consolas: 4, menlo: 4, monaco: 4, 'lucida console': 4,
}

/** The stack of the first family named that we know, or the nearest of ours; null when none is known. */
export function nearestFont(value: string): string | null {
  for (const part of String(value ?? '').split(',')) {
    const name = part.replace(/["']/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
    if (name in NEAR) return FONT_FAMILIES[NEAR[name]].stack
  }
  return null
}

const SIZE_WORD: Record<string, number> = { 'xx-small': 9, 'x-small': 10, small: 13, large: 18, 'x-large': 24, 'xx-large': 32 }

/** A size from another program (px, pt or a keyword) as whole px inside our limits. */
export function pastedSize(value: string): string | null {
  const v = String(value ?? '').trim().toLowerCase()
  const px = SIZE_WORD[v] ?? (/^[\d.]+(px|pt)$/.test(v) ? cleanLen(v, 400) : null)
  if (px === null || px === undefined || px <= 0) return null
  return `${Math.min(MAX_FONT_PX, Math.max(MIN_FONT_PX, px))}px`
}

// ── reading a tag ────────────────────────────────────────────────────────────
const decode = (v: string) => v.replace(/&quot;/gi, '"').replace(/&#0*39;|&apos;/gi, "'").replace(/&#0*58;/g, ':').replace(/&amp;/gi, '&')

function attrsOf(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of raw.matchAll(/([a-zA-Z_:][-\w:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    const name = m[1].toLowerCase()
    if (!(name in out)) out[name] = decode(m[2] ?? m[3] ?? m[4] ?? '')
  }
  return out
}

function declsOf(style: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const decl of String(style ?? '').split(';')) {
    const i = decl.indexOf(':')
    if (i < 0) continue
    const prop = decl.slice(0, i).trim().toLowerCase()
    const value = decl.slice(i + 1).replace(/\s*!important\s*$/i, '').trim()
    if (prop && value && value.length <= 160) out.set(prop, value)
  }
  return out
}

interface Look { st: TextStyle; bold: boolean | null; italic: boolean; underline: boolean; strike: boolean; hidden: boolean }

/** What an element's own style says about the look of its words. */
function lookOf(d: Map<string, string>, a: Record<string, string>, tag: string): Look {
  const st: TextStyle = {}
  const color = looseColor(d.get('color') ?? '') ?? (tag === 'font' ? looseColor(a.color ?? '') : null)
  if (color) st.color = color
  const bg = looseColor(d.get('background-color') ?? '') ?? looseColor(d.get('background') ?? '')
  if (bg) st.background = bg
  const family = nearestFont(d.get('font-family') ?? '') ?? (tag === 'font' ? nearestFont(a.face ?? '') : null)
  if (family) st.family = family
  const size = pastedSize(d.get('font-size') ?? '') ?? (tag === 'font' ? fontTagSize(a.size ?? '') : null)
  if (size) st.size = size
  const fw = (d.get('font-weight') ?? '').toLowerCase()
  const bold = !fw ? null : fw === 'bold' || fw === 'bolder' || Number(fw) >= 600 ? true : fw === 'normal' || fw === 'lighter' || (Number(fw) > 0 && Number(fw) < 600) ? false : null
  const deco = `${d.get('text-decoration') ?? ''} ${d.get('text-decoration-line') ?? ''}`.toLowerCase()
  const hidden = /^none$/i.test(d.get('display') ?? '') || /^hidden$/i.test(d.get('visibility') ?? '') || /^all$/i.test(d.get('mso-hide') ?? '')
  return { st, bold, italic: /^(italic|oblique)$/i.test(d.get('font-style') ?? ''), underline: /underline/.test(deco), strike: /line-through/.test(deco), hidden }
}

// Gone with everything inside them.
const DROP = new Set(['script', 'style', 'head', 'title', 'iframe', 'object', 'embed', 'svg', 'math', 'noscript', 'template', 'select', 'textarea', 'button', 'canvas', 'video', 'audio', 'xml', 'applet', 'frameset', 'map'])
// Never have an end tag.
const VOID = new Set(['br', 'img', 'hr', 'col', 'input', 'meta', 'link', 'wbr', 'area', 'base', 'source', 'track', 'param'])
// Become a plain line.
const LINE = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'center', 'address', 'pre', 'figure', 'figcaption', 'dl', 'dt', 'dd', 'details', 'summary', 'fieldset', 'caption'])
// An unclosed <p> ends at the next block, but never from inside a cell or a list item.
const CELL = ['td', 'th', 'li', 'table', 'blockquote']
const BLOCK_EDGE = /<(?:\/?(?:div|table|tbody|thead|tr|td|th|ul|ol|li|blockquote)\b[^>]*|br)>$/
const HEAD_PX: Record<string, number> = { h1: 26, h2: 22, h3: 18, h4: 16, h5: 14, h6: 13 }

interface Open {
  tag: string          // the tag as it was read
  out: string | null   // the tag as it was written (null: nothing was written for it)
  close: string        // what closing it writes
  drop: boolean        // nothing inside is kept
  bold: boolean        // the words inside are bold
  table?: { cols: (string | null)[]; col: number; grid: boolean }
  rowLook?: Look       // a row's own colours, handed to its cells
}

/**
 * Another program's clipboard HTML as the editor's own markup. Returns '' when
 * nothing worth keeping is in it (the caller then pastes the plain text).
 */
export function cleanPaste(input: string): string {
  let html = String(input ?? '')
  if (!html.trim() || html.length > MAX_PASTE_HTML) return ''
  // The fragment that was copied, where the program marks it (Windows always does).
  const start = html.indexOf('<!--StartFragment-->')
  const end = html.lastIndexOf('<!--EndFragment-->')
  if (start >= 0 && end > start) html = html.slice(start + 20, end)
  html = html.replace(/\u0000/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[[^\]]*\]>/g, '').replace(/<![^>]*>/g, '').replace(/<\?[^>]*>/g, '')

  const out: string[] = []
  const stack: Open[] = []
  const top = () => stack[stack.length - 1]
  const dropping = () => stack.some((o) => o.drop)
  const inBold = () => stack.some((o) => o.bold)
  const inRow = () => { for (let i = stack.length - 1; i >= 0; i--) { if (stack[i].out === 'tr') return true; if (stack[i].out === 'table') return false } return false }
  const tableOf = () => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].table) return stack[i].table; return undefined }

  function pop() { const o = stack.pop(); if (o && !dropping()) out.push(o.close) }
  /** Close everything down to and including the nearest written `tag`; stops at `fence`. */
  function closeTo(tag: string, fence: string[] = []) {
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i].out && fence.includes(stack[i].out as string)) return
      if (stack[i].out === tag) { while (stack.length > i) pop(); return }
    }
  }
  /** Open `write` (already cleaned markup) plus the wrappers its look asks for. */
  function push(tag: string, outTag: string | null, write: string, close: string, look: Look | null, extra: Partial<Open> = {}) {
    let opening = write, closing = close, bold = false
    if (look) {
      const css = textStyleCss(look.st)
      if (css) { opening += `<span style="${css}">`; closing = `</span>${closing}` }
      if (look.bold === true && !inBold()) { opening += '<b>'; closing = `</b>${closing}`; bold = true }
      if (look.italic) { opening += '<i>'; closing = `</i>${closing}` }
      if (look.underline && outTag !== 'a') { opening += '<u>'; closing = `</u>${closing}` }
      if (look.strike) { opening += '<s>'; closing = `</s>${closing}` }
    }
    if (!dropping()) out.push(opening)
    stack.push({ tag, out: outTag, close: closing, drop: false, bold, ...extra })
  }

  const token = /<\/?([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+|</g
  let count = 0
  for (const m of html.matchAll(token)) {
    if (++count > 60_000) break
    const whole = m[0]
    if (!m[1]) {
      // Words. A line break in the source is only a space; another program's
      // markup is never trusted to be text, so the two signs are written out.
      if (dropping()) continue
      const t = top()
      const between = t && (t.out === 'table' || t.out === 'tbody' || t.out === 'thead' || t.out === 'tr' || t.out === 'ul' || t.out === 'ol')
      let text = whole.replace(/[\r\n\t]+/g, ' ')
      // Space between two blocks, or at the start of one, is the source's indentation.
      if (between || !out.length || BLOCK_EDGE.test(out[out.length - 1])) text = text.replace(/^ +/, '')
      if (!text) continue
      out.push(text.replace(/</g, '&lt;').replace(/>/g, '&gt;'))
      continue
    }
    const tag = m[1].toLowerCase()
    const closing = whole.startsWith('</')
    if (closing) {
      // The nearest open tag of that name ends, with whatever was left open inside it.
      for (let i = stack.length - 1; i >= 0; i--) if (stack[i].tag === tag) { while (stack.length > i) pop(); break }
      continue
    }
    const selfClosed = /\/\s*>$/.test(whole)
    if (stack.length > 80) { if (!VOID.has(tag) && !selfClosed) stack.push({ tag, out: null, close: '', drop: dropping(), bold: false }); continue }
    const a = attrsOf(m[2] ?? '')
    const d = declsOf(a.style ?? '')
    const look = lookOf(d, a, tag)
    const leaf = VOID.has(tag) || selfClosed

    if (DROP.has(tag) || look.hidden || /ignore/i.test(d.get('mso-list') ?? '')) { if (!leaf) stack.push({ tag, out: null, close: '', drop: true, bold: false }); continue }
    if (tag === 'br') { if (!dropping()) out.push('<br>'); continue }
    if (tag === 'col') {
      // A spreadsheet states its column widths here and nowhere else.
      const t = tableOf()
      if (t) { const n = cleanCount(a.span ?? '', 1, 50) ?? 1; const w = cleanWidth(d.get('width') ?? '') ?? cleanWidth(a.width ?? ''); for (let i = 0; i < n && t.cols.length < 60; i++) t.cols.push(w) }
      continue
    }
    if (leaf) continue   // a picture, a rule, a form field: not kept

    if (tag === 'b' || tag === 'strong') {
      // Google Docs wraps the whole copy in <b style="font-weight:normal">: that is not bold.
      const on = look.bold !== false && !inBold()
      push(tag, on ? 'b' : null, on ? '<b>' : '', on ? '</b>' : '', { ...look, bold: null }, { bold: on })
    } else if (tag === 'i' || tag === 'em') push(tag, 'i', '<i>', '</i>', { ...look, italic: false })
    else if (tag === 'u' || tag === 'ins') push(tag, 'u', '<u>', '</u>', { ...look, underline: false })
    else if (tag === 's' || tag === 'strike' || tag === 'del') push(tag, 's', '<s>', '</s>', { ...look, strike: false })
    else if (tag === 'a') {
      const href = (a.href ?? '').trim()
      const ok = /^(https?:\/\/|mailto:)/i.test(href) && !/[\s<>"']/.test(href) && href.length <= 2000
      push(tag, ok ? 'a' : null, ok ? `<a href="${href.replace(/&/g, '&amp;')}" target="_blank" rel="noopener noreferrer">` : '', ok ? '</a>' : '', ok ? look : { ...look, underline: false })
    } else if (tag === 'ul' || tag === 'ol') { closeTo('p', CELL); push(tag, tag, `<${tag}>`, `</${tag}>`, null) }
    else if (tag === 'li') {
      closeTo('li', ['ul', 'ol'])
      // An item outside any list (a fragment copied from the middle of one) is a line.
      const inList = top()?.out === 'ul' || top()?.out === 'ol'
      const css = cleanBlockStyle(a.style ?? '', a.align ?? '')
      // Its words carry their own look; a wrapper here would sit around the lines inside it.
      push(tag, inList ? 'li' : 'div', `<${inList ? 'li' : 'div'}${css ? ` style="${css}"` : ''}>`, inList ? '</li>' : '</div>', null)
    } else if (tag in HEAD_PX) {
      const css = cleanBlockStyle(a.style ?? '', a.align ?? '')
      const st = { ...look.st, size: look.st.size ?? `${HEAD_PX[tag]}px` }
      push(tag, 'div', `<div${css ? ` style="${css}"` : ''}>`, '</div>', { ...look, st, bold: look.bold === false ? false : true })
    } else if (tag === 'table') {
      closeTo('p', CELL)
      const css = cleanTableStyle(a.style ?? '', { width: a.width, bgcolor: a.bgcolor })
      const parts = css.split(';').filter(Boolean)
      const collapse = parts.includes('border-collapse:collapse')
      const n = (name: string, max: number, fallback: number | null) => { const v = cleanCount(a[name] ?? '', 0, max) ?? fallback; return v === null ? '' : ` ${name}="${v}"` }
      push(tag, 'table', `<table${n('border', 8, null)}${n('cellpadding', 40, null)}${n('cellspacing', 40, collapse ? 0 : null)} style="${parts.join(';')}">`, '</table>', null, { table: { cols: [], col: 0, grid: (cleanCount(a.border ?? '', 0, 8) ?? 0) > 0 } })
    } else if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') {
      if (!tableOf()) { stack.push({ tag, out: null, close: '', drop: false, bold: false }); continue }
      closeTo('tr', ['table']); closeTo('thead', ['table']); closeTo('tbody', ['table'])
      const t = tag === 'thead' ? 'thead' : 'tbody'
      push(tag, t, `<${t}>`, `</${t}>`, null)
    } else if (tag === 'tr') {
      const t = tableOf()
      if (!t) { push(tag, 'div', '<div>', '</div>', null); continue }
      closeTo('tr', ['table'])
      t.col = 0
      // A row's own colour is each of its cells' (a mail client does not read it on the row).
      push(tag, 'tr', '<tr>', '</tr>', null, { rowLook: look })
    } else if (tag === 'td' || tag === 'th') {
      const t = tableOf()
      if (!t) { push(tag, null, '', ' ', look); continue }
      closeTo('td', ['table']); closeTo('th', ['table'])
      if (!inRow()) push('tr', 'tr', '<tr>', '</tr>', null)
      const row = [...stack].reverse().find((o) => o.out === 'tr')
      const span = cleanCount(a.colspan ?? '', 1, 50) ?? 1
      const colWidth = !d.get('width') && !a.width && span === 1 ? t.cols[t.col] ?? undefined : undefined
      t.col += span
      // Defaults first, the cell's own style after them, so its own always wins:
      // a row's colours are each of its cells' (a mail client does not read them
      // on the row), and border="1" on the table is how a spreadsheet asks for
      // its grid lines (each mail client draws that attribute differently).
      const rowLook = row?.rowLook?.st
      const pre = `${t.grid ? 'border:1px solid #cccccc;' : ''}${rowLook?.background ? `background-color:${rowLook.background};` : ''}${rowLook?.color ? `color:${rowLook.color};` : ''}`
      const css = cleanCellStyle(pre + (a.style ?? ''), { width: a.width ?? colWidth ?? undefined, align: a.align, valign: a.valign, bgcolor: a.bgcolor })
      const rs = cleanCount(a.rowspan ?? '', 1, 200)
      // The cell carries its own colours; its font, size and weight go on the words.
      const words: Look = { ...look, st: { family: look.st.family, size: look.st.size }, bold: look.bold ?? (tag === 'th' ? true : null) }
      push(tag, tag, `<${tag}${span > 1 ? ` colspan="${span}"` : ''}${rs && rs > 1 ? ` rowspan="${rs}"` : ''}${css ? ` style="${css}"` : ''}>`, `</${tag}>`, words)
    } else if (tag === 'blockquote') { closeTo('p', CELL); push(tag, 'blockquote', '<blockquote>', '</blockquote>', look) }
    else if (LINE.has(tag)) {
      if (tag === 'p') closeTo('p', CELL)
      // Google Docs puts each list item's words in a <p>: that is the item itself.
      if (tag === 'p' && top()?.out === 'li') { push(tag, null, '', '', look); continue }
      const css = cleanBlockStyle(a.style ?? '', a.align ?? '')
      // Always a <div>: a mail client gives <p> a margin of its own, and the
      // editor shows none, so a <p> would not arrive as it looked here.
      push(tag, tag === 'p' ? 'p' : 'div', `<div${css ? ` style="${css}"` : ''}>`, '</div>', look)
      // Word writes a list as paragraphs with the bullet in a symbol font.
      if (d.has('mso-list') && !dropping()) out.push('\u2022 ')
    } else {
      // span, font, and everything unknown (o:p, google-sheets-html-origin, …):
      // the tag goes, the look of its words stays.
      push(tag, null, '', '', look)
    }
  }
  while (stack.length) pop()

  let result = out.join('')
  // Tidy: wrappers left with nothing in them, and the space a paste leaves at its edges.
  for (let i = 0; i < 6; i++) {
    const before = result
    result = unwrapOuter(result.replace(/<(span|b|i|u|s|a)\b[^>]*><\/\1>/g, '').replace(/<div><\/div>/g, ''))
    if (result === before) break
  }
  const blank = '(?:\\s|&nbsp;|<br>|<div>(?:\\s|&nbsp;|<br>)*<\\/div>)+'
  result = result.replace(new RegExp(`^${blank}`), '').replace(new RegExp(`${blank}$`), '')
  // A table at the very end leaves nowhere to put the caret after it.
  if (/<\/table>$/.test(result)) result += '<div><br></div>'
  return hasContent(result) ? result : ''
}

/** One plain <div> around everything (Gmail's dir="ltr" wrapper) is taken off:
 *  inside the editor it would make every later line a child of it. */
function unwrapOuter(html: string): string {
  if (!html.startsWith('<div>') || !html.endsWith('</div>')) return html
  let depth = 0
  for (const m of html.matchAll(/<(\/?)div\b[^>]*>/g)) {
    depth += m[1] ? -1 : 1
    if (depth === 0 && (m.index ?? 0) + m[0].length < html.length) return html   // the first div ends before the end
  }
  const inner = html.slice(5, -6)
  return /<(div|table|ul|ol|blockquote)\b/.test(inner) ? inner : html
}

/** Is there anything to paste: a word, or a table? */
export function hasContent(html: string): boolean {
  return /<table\b/i.test(html) || html.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').trim().length > 0
}

/** Is this more than its own plain text: is any formatting in it at all? */
export function hasLook(html: string): boolean {
  return /<(table|b|i|u|s|a|ul|ol|span)\b/i.test(html) || /<div style=/i.test(html)
}
