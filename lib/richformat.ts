// Font, size, text colour and highlight in an email body (18 Dec 2026).
//
// The whole of what an agent can do to the LOOK of their words, as data: five
// fonts every mail client has, four sizes, and two small palettes. The editor
// offers exactly these, and the sanitiser (lib/richtext.ts) keeps exactly four
// CSS properties on a <span>, each with a value this file agrees to:
//
//   font-family        one of FONT_FAMILIES, written out as its full stack
//   font-size          one of FONT_SIZES, in px
//   color              a plain hex colour
//   background-color   a plain hex colour
//
// Nothing else survives: no url(), no expression(), no position, no other
// property, no other shape of value. What comes out is rebuilt from the parsed
// value, never copied through, so there is nothing of the input left to audit.
//
// Pure, no DOM and no server imports: the editor, both front ends, the send
// routes and the tests all read the same lists.

export interface FontChoice { id: string; label: string; stack: string }

/** The first entry is the default: choosing it takes the font off again. */
export const FONT_FAMILIES: readonly FontChoice[] = [
  { id: 'arial', label: 'Sans Serif', stack: 'Arial, Helvetica, sans-serif' },
  { id: 'georgia', label: 'Georgia', stack: 'Georgia, serif' },
  { id: 'verdana', label: 'Verdana', stack: 'Verdana, Geneva, sans-serif' },
  { id: 'times new roman', label: 'Times New Roman', stack: "'Times New Roman', Times, serif" },
  { id: 'courier new', label: 'Courier New', stack: "'Courier New', Courier, monospace" },
]

export interface SizeChoice { id: 'small' | 'normal' | 'large' | 'huge'; label: string; px: number }

/** Normal is the mail client's own size: choosing it takes the size off again. */
export const FONT_SIZES: readonly SizeChoice[] = [
  { id: 'small', label: 'Small', px: 11 },
  { id: 'normal', label: 'Normal', px: 14 },
  { id: 'large', label: 'Large', px: 18 },
  { id: 'huge', label: 'Huge', px: 26 },
]

export const TEXT_COLORS: readonly { hex: string; label: string }[] = [
  { hex: '#000000', label: 'Black' }, { hex: '#4b5563', label: 'Grey' }, { hex: '#b91c1c', label: 'Red' },
  { hex: '#c2410c', label: 'Orange' }, { hex: '#15803d', label: 'Green' }, { hex: '#0f766e', label: 'Teal' },
  { hex: '#1d4ed8', label: 'Blue' }, { hex: '#7e22ce', label: 'Purple' }, { hex: '#be185d', label: 'Pink' },
]

export const HIGHLIGHT_COLORS: readonly { hex: string; label: string }[] = [
  { hex: '#fff59d', label: 'Yellow' }, { hex: '#bbf7d0', label: 'Green' }, { hex: '#bae6fd', label: 'Blue' },
  { hex: '#fbcfe8', label: 'Pink' }, { hex: '#fed7aa', label: 'Orange' }, { hex: '#e5e7eb', label: 'Grey' },
]

const hex2 = (n: number) => n.toString(16).padStart(2, '0')

/** A colour as #rrggbb, from the two shapes a browser writes; null for anything else. */
export function cleanColor(v: string): string | null {
  const s = String(v ?? '').trim().toLowerCase()
  let m = /^#([0-9a-f]{3})$/.exec(s)
  if (m) return `#${m[1].split('').map((c) => c + c).join('')}`
  m = /^#([0-9a-f]{6})$/.exec(s)
  if (m) return `#${m[1]}`
  m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(s)
  if (m) {
    const n = [Number(m[1]), Number(m[2]), Number(m[3])]
    return n.every((x) => x <= 255) ? `#${n.map(hex2).join('')}` : null
  }
  return null
}

/** The full stack of the font whose FIRST family is named; null when it is not one of ours. */
export function cleanFontFamily(v: string): string | null {
  const first = String(v ?? '').split(',')[0].replace(/["']/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
  if (!first || !/^[a-z -]+$/.test(first)) return null
  const hit = FONT_FAMILIES.find((f) => f.id === first) ?? (first === 'sans-serif' || first === 'helvetica' ? FONT_FAMILIES[0] : null)
  return hit ? hit.stack : null
}

// The keywords are what a browser's own "font size" command writes (1 to 7);
// the editor turns them into px at once, and this is the same table for a
// browser that did not.
const SIZE_WORDS: Record<string, number> = { 'x-small': 11, 'small': 13, 'large': 18, 'x-large': 18, 'xx-large': 26, 'xxx-large': 26, '-webkit-xxx-large': 26 }

/** The smallest and largest text an email may carry. The toolbar offers four
 *  sizes; a pasted template keeps the size it had (19 Dec 2026), inside these. */
export const MIN_FONT_PX = 8
export const MAX_FONT_PX = 48

/** A size as whole px inside the limits; null for anything else ("medium" included: it is no size at all). */
export function cleanFontSize(v: string): string | null {
  const s = String(v ?? '').trim().toLowerCase()
  const m = /^(\d{1,2})px$/.exec(s)
  const px = m ? Number(m[1]) : SIZE_WORDS[s]
  return px && px >= MIN_FONT_PX && px <= MAX_FONT_PX ? `${px}px` : null
}

/** <font size="1..7">, for a browser that still writes that element. */
export function fontTagSize(v: string): string | null {
  const n = Number(String(v ?? '').trim())
  if (!Number.isInteger(n)) return null
  return n <= 2 && n >= 1 ? '11px' : n === 4 || n === 5 ? '18px' : n === 6 || n === 7 ? '26px' : null
}

export interface TextStyle { color?: string; background?: string; family?: string; size?: string }

const decode = (v: string) => v.replace(/&quot;/gi, '"').replace(/&#0*39;|&apos;/gi, "'").replace(/&amp;/gi, '&')

/** What a style attribute's VALUE says about our four properties. Anything it
 *  says about anything else, or in any shape not listed above, is not read. */
export function parseTextStyle(styleValue: string): TextStyle {
  const out: TextStyle = {}
  for (const decl of decode(String(styleValue ?? '')).split(';')) {
    const i = decl.indexOf(':')
    if (i < 0) continue
    const prop = decl.slice(0, i).trim().toLowerCase()
    const value = decl.slice(i + 1).replace(/\s*!important\s*$/i, '').trim()
    if (!value || value.length > 120) continue
    if (prop === 'color') { const c = cleanColor(value); if (c) out.color = c }
    else if (prop === 'background-color') { const c = cleanColor(value); if (c) out.background = c }
    else if (prop === 'font-family') { const f = cleanFontFamily(value); if (f) out.family = f }
    else if (prop === 'font-size') { const z = cleanFontSize(value); if (z) out.size = z }
  }
  return out
}

/** The style attribute this code writes itself, in one fixed order; '' when there is nothing to say. */
export function textStyleCss(s: TextStyle): string {
  return [
    s.family ? `font-family:${s.family}` : '',
    s.size ? `font-size:${s.size}` : '',
    s.color ? `color:${s.color}` : '',
    s.background ? `background-color:${s.background}` : '',
  ].filter(Boolean).join(';')
}

/** A style attribute's value, cleaned: only our four properties, only our values. */
export const cleanTextStyle = (styleValue: string): string => textStyleCss(parseTextStyle(styleValue))

// ── Lines and tables (19 Dec 2026) ───────────────────────────────────────────
// A pasted quote template is a few small tables with coloured header cells and
// borders (lib/pastehtml.ts). The sanitiser keeps, beside the four properties
// above on a <span>:
//
//   a line (div, p, li)   text-align
//   a table               width, border, border-collapse, background-color
//   a cell (td, th)       width, border (or one per side), padding,
//                         background-color, color, text-align, vertical-align
//
// Same rule as above: every value is parsed and written out again by this
// file, in one fixed order. A length is whole px (pt is converted), a colour
// is #rrggbb, a keyword is one of the few listed. Nothing is copied through.

const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', yellow: '#ffff00', lime: '#00ff00', green: '#008000', blue: '#0000ff',
  cyan: '#00ffff', aqua: '#00ffff', magenta: '#ff00ff', fuchsia: '#ff00ff', orange: '#ffa500', purple: '#800080', navy: '#000080',
  teal: '#008080', maroon: '#800000', olive: '#808000', gray: '#808080', grey: '#808080', silver: '#c0c0c0', pink: '#ffc0cb',
  gold: '#ffd700', brown: '#a52a2a', windowtext: '#000000', lightgray: '#d3d3d3', lightgrey: '#d3d3d3', darkgray: '#a9a9a9', darkgrey: '#a9a9a9',
}

/** A colour from another program's markup: also a common name, and rgba() when it is fully opaque. */
export function looseColor(v: string): string | null {
  const s = String(v ?? '').trim().toLowerCase()
  const c = cleanColor(s)
  if (c) return c
  if (NAMED[s]) return NAMED[s]
  const m = /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(1|1\.0+|100%)\s*\)$/.exec(s)
  return m ? cleanColor(`rgb(${m[1]},${m[2]},${m[3]})`) : null
}

/** A length as whole px (px, pt, in, cm, mm, or a bare 0), within [0, max]; null otherwise. */
export function cleanLen(v: string, max: number): number | null {
  const m = /^(\d{0,4}(?:\.\d{1,4})?)(px|pt|in|cm|mm)?$/.exec(String(v ?? '').trim().toLowerCase())
  if (!m || m[1] === '' || m[1] === '.') return null
  const n = Number(m[1])
  if (!Number.isFinite(n)) return null
  if (!m[2] && n !== 0) return null
  const px = n * ({ px: 1, pt: 4 / 3, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 }[m[2] ?? 'px'] ?? 1)
  const r = px > 0 && px < 1 ? 1 : Math.round(px)
  return r >= 0 && r <= max ? r : null
}

/** A width: px (attribute numbers too) or a percentage. */
export function cleanWidth(v: string): string | null {
  const s = String(v ?? '').trim().toLowerCase()
  const pc = /^(\d{1,3}(?:\.\d{1,2})?)%$/.exec(s)
  if (pc) { const n = Number(pc[1]); return n >= 1 && n <= 100 ? `${Math.round(n)}%` : null }
  const px = /^\d{1,4}$/.test(s) ? Number(s) : cleanLen(s, 2000)
  return px !== null && px >= 8 && px <= 2000 ? `${px}px` : null
}

const ALIGN = new Set(['left', 'center', 'right', 'justify'])
const VALIGN = new Set(['top', 'middle', 'bottom', 'baseline'])
const LINE = new Set(['solid', 'dashed', 'dotted', 'double'])
const WIDTH_WORD: Record<string, number> = { thin: 1, medium: 2, thick: 4 }
type Side = 'top' | 'right' | 'bottom' | 'left'
const SIDES: Side[] = ['top', 'right', 'bottom', 'left']
interface Edge { w?: number; s?: string; c?: string; none?: boolean }

function declsOf(styleValue: string): [string, string][] {
  const out: [string, string][] = []
  for (const decl of decode(String(styleValue ?? '')).split(';')) {
    const i = decl.indexOf(':')
    if (i < 0) continue
    const prop = decl.slice(0, i).trim().toLowerCase()
    const value = decl.slice(i + 1).replace(/\s*!important\s*$/i, '').trim()
    // A parenthesis is only ever a colour's: url(), expression(), calc(), var() are never read.
    if (!prop || !value || value.length > 120 || /[\\{}<>@]|\/\*/.test(value)) continue
    if (/[()]/.test(value.replace(/rgba?\([\d\s,.%]+\)/gi, ''))) continue
    if (/url|expression|calc|var|attr|image|gradient/i.test(value)) continue
    out.push([prop, value])
  }
  return out
}

/** "1px solid #ccc", "solid windowtext 1.0pt", "none": the parts in any order. */
function edgeOf(value: string): Edge | null {
  const v = value.trim().toLowerCase()
  if (v === 'none' || v === '0' || v === '0px' || v === 'hidden' || v === 'medium none') return { none: true }
  const e: Edge = {}
  // rgb(…) holds spaces: lift it out before splitting on them.
  const rgb = /rgba?\([^)]*\)/.exec(v)
  const parts = (rgb ? v.replace(rgb[0], ' ') : v).split(/\s+/).filter(Boolean)
  if (rgb) { const c = looseColor(rgb[0].replace(/\s+/g, '')); if (!c) return null; e.c = c }
  for (const part of parts) {
    if (part === 'none' || part === 'hidden') return { none: true }
    if (LINE.has(part)) e.s = part
    else if (part in WIDTH_WORD) e.w = WIDTH_WORD[part]
    else if (cleanLen(part, 8) !== null && /\d/.test(part)) e.w = cleanLen(part, 8) ?? undefined
    else { const c = looseColor(part); if (!c) return null; e.c = c }
  }
  if (e.w === 0) return { none: true }
  return e
}

const edgeCss = (e: Edge) => (e.none ? 'none' : `${e.w ?? 1}px ${e.s ?? 'solid'} ${e.c ?? '#000000'}`)
const edgeReal = (e: Edge | undefined) => !!e && (e.none || !!e.s || e.w !== undefined)

function bordersOf(decls: [string, string][]): string[] {
  const edges: Partial<Record<Side, Edge>> = {}
  const each = (fn: (side: Side) => void) => SIDES.forEach(fn)
  for (const [prop, value] of decls) {
    if (prop === 'border') { const e = edgeOf(value); if (e) each((s) => { edges[s] = { ...e } }) }
    else if (/^border-(top|right|bottom|left)$/.test(prop)) { const e = edgeOf(value); if (e) edges[prop.slice(7) as Side] = e }
    else if (prop === 'border-style' || prop === 'border-width' || prop === 'border-color') {
      // One value for all four sides; the two- to four-value forms are not read.
      if (/\s/.test(value.replace(/rgba?\([^)]*\)/, 'x'))) continue
      const e = edgeOf(value); if (!e) continue
      each((s) => { edges[s] = e.none ? { none: true } : { ...(edges[s]?.none ? {} : edges[s]), ...e } })
    } else {
      const m = /^border-(top|right|bottom|left)-(style|width|color)$/.exec(prop)
      if (m) { const e = edgeOf(value); if (e) { const s = m[1] as Side; edges[s] = e.none ? { none: true } : { ...(edges[s]?.none ? {} : edges[s]), ...e } } }
    }
  }
  const real = SIDES.filter((s) => edgeReal(edges[s]))
  if (!real.length) return []
  const css = SIDES.map((s) => (edgeReal(edges[s]) ? edgeCss(edges[s] as Edge) : null))
  if (css.every((c) => c !== null && c === css[0])) return [`border:${css[0]}`]
  return SIDES.flatMap((s, i) => (css[i] ? [`border-${s}:${css[i]}`] : []))
}

function paddingOf(value: string): string | null {
  const parts = value.trim().split(/\s+/)
  if (parts.length < 1 || parts.length > 4) return null
  const px = parts.map((p) => cleanLen(p, 60))
  return px.every((n) => n !== null) ? px.map((n) => (n === 0 ? '0' : `${n}px`)).join(' ') : null
}

function boxCss(styleValue: string, o: { cell: boolean; widthAttr?: string; alignAttr?: string; valignAttr?: string; bgAttr?: string }): string {
  const decls = declsOf(styleValue)
  const get = (name: string) => { let v = ''; for (const [p, val] of decls) if (p === name) v = val; return v }
  const out: string[] = []
  const width = cleanWidth(get('width')) ?? (o.widthAttr ? cleanWidth(o.widthAttr) : null)
  if (width) out.push(`width:${width}`)
  // Always stated. Chrome's insertHTML drops a declaration that equals what the
  // page's own stylesheet already gives (ours collapses every table), so a pasted
  // table reached the customer without it and every line was drawn twice.
  if (!o.cell) out.push(`border-collapse:${get('border-collapse').toLowerCase() === 'separate' ? 'separate' : 'collapse'}`)
  out.push(...bordersOf(decls))
  if (o.cell) { const pad = paddingOf(get('padding')); if (pad) out.push(`padding:${pad}`) }
  const bg = looseColor(get('background-color')) ?? looseColor(get('background')) ?? (o.bgAttr ? looseColor(o.bgAttr) : null)
  if (bg) out.push(`background-color:${bg}`)
  if (o.cell) {
    const color = looseColor(get('color')); if (color) out.push(`color:${color}`)
    const ta = (get('text-align') || o.alignAttr || '').toLowerCase(); if (ALIGN.has(ta)) out.push(`text-align:${ta}`)
    const va = (get('vertical-align') || o.valignAttr || '').toLowerCase(); if (VALIGN.has(va)) out.push(`vertical-align:${va}`)
  }
  return out.join(';')
}

/** A cell's style attribute, cleaned (its width, align, valign and bgcolor attributes folded in). */
export const cleanCellStyle = (styleValue: string, attrs: { width?: string; align?: string; valign?: string; bgcolor?: string } = {}): string =>
  boxCss(styleValue, { cell: true, widthAttr: attrs.width, alignAttr: attrs.align, valignAttr: attrs.valign, bgAttr: attrs.bgcolor })

/** A table's style attribute, cleaned. */
export const cleanTableStyle = (styleValue: string, attrs: { width?: string; bgcolor?: string } = {}): string =>
  boxCss(styleValue, { cell: false, widthAttr: attrs.width, bgAttr: attrs.bgcolor })

/** A line's style attribute: its alignment, when it is not the default. */
export function cleanBlockStyle(styleValue: string, alignAttr = ''): string {
  let ta = alignAttr.trim().toLowerCase()
  for (const [p, v] of declsOf(styleValue)) if (p === 'text-align') ta = v.toLowerCase()
  return ALIGN.has(ta) && ta !== 'left' ? `text-align:${ta}` : ''
}

/** A small whole number for colspan, rowspan, border, cellpadding and cellspacing. */
export function cleanCount(v: string, min: number, max: number): number | null {
  const s = String(v ?? '').trim()
  if (!/^\d{1,3}$/.test(s)) return null
  const n = Number(s)
  return n >= min && n <= max ? n : null
}
