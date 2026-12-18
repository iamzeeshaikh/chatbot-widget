// The browser half of pasting and of tables in the email editor (19 Dec 2026).
//
//   paste      the clipboard's formatted copy, cleaned by lib/pastehtml.ts and
//              then by the send sanitiser, goes in where the caret is; with
//              nothing formatted in it (or when asked), the plain text does.
//   tables     Tab and Shift+Tab move between cells (Tab in the last cell adds
//              a row); a table can be inserted, grow or lose a row or a
//              column, and go.
//
// Client only (it touches `document`); both front ends' editors use it.

import { cleanPaste, hasLook } from './pastehtml'
import { sanitizeHtml } from './richtext'

/** The formatted copy on the clipboard as markup the editor may hold; '' when
 *  there is none, or nothing in it is more than its own plain text. */
export function pastedHtml(data: DataTransfer | null): string {
  const raw = data?.getData('text/html') ?? ''
  if (!raw.trim()) return ''
  const clean = cleanPaste(raw)
  return clean && hasLook(clean) ? sanitizeHtml(clean) : ''
}

/** Put cleaned markup in at the caret. insertHTML keeps the browser's own undo
 *  history, so Ctrl+Z takes the paste out again like any other edit. */
export function insertClean(root: HTMLElement, html: string) {
  root.focus()
  document.execCommand('insertHTML', false, html)
}

const CELL = 'td, th'

/** The cell the caret is in, when it is in a table of this editor. */
export function cellAtCaret(root: HTMLElement): HTMLTableCellElement | null {
  const sel = window.getSelection()
  const n = sel && sel.rangeCount > 0 ? sel.anchorNode : null
  if (!n || !root.contains(n)) return null
  const el = n instanceof Element ? n : n.parentElement
  const cell = el?.closest(CELL) as HTMLTableCellElement | null
  return cell && root.contains(cell) ? cell : null
}

function caretInto(cell: Element, all: boolean) {
  const sel = window.getSelection()
  if (!sel) return
  const r = document.createRange()
  r.selectNodeContents(cell)
  // An empty cell holds one <br>: the caret goes before it, not around it.
  if (!all || !cell.textContent) r.collapse(true)
  sel.removeAllRanges()
  sel.addRange(r)
}

const ownCells = (table: HTMLTableElement) => [...table.querySelectorAll<HTMLTableCellElement>(CELL)].filter((c) => c.closest('table') === table)

/** A new empty row under `row`, with the same cells (their widths, borders and
 *  padding, not a header row's colours or its words). */
function rowAfter(row: HTMLTableRowElement): HTMLTableRowElement {
  const next = row.cloneNode(false) as HTMLTableRowElement
  for (const c of [...row.children]) {
    if (!(c instanceof HTMLTableCellElement)) continue
    const cell = document.createElement('td')
    const span = c.getAttribute('colspan'); if (span) cell.setAttribute('colspan', span)
    // The whole style, minus the colours. Not property by property: the browser
    // may hold a border as width and colour with no style (it drops what the
    // page's stylesheet already says), and then the `border` shorthand reads empty.
    cell.style.cssText = c.style.cssText
    cell.style.backgroundColor = ''
    cell.style.color = ''
    if (cell.style.borderTopWidth || cell.style.borderLeftWidth || cell.style.borderBottomWidth || cell.style.borderRightWidth) { if (!cell.style.borderStyle) cell.style.borderStyle = 'solid' }
    cell.appendChild(document.createElement('br'))
    next.appendChild(cell)
  }
  // A row under a header row belongs to the body, not to the head.
  const head = row.parentElement?.tagName === 'THEAD' ? row.parentElement : null
  const table = row.closest('table')
  if (head && table) { const body = table.tBodies[0] ?? table.appendChild(document.createElement('tbody')); body.insertBefore(next, body.firstChild) }
  else row.after(next)
  return next
}

/** Tab inside a table moves to the next cell (Shift+Tab to the one before);
 *  from the last cell it adds a row. True when the key was used. */
export function tableKey(e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; preventDefault: () => void }, root: HTMLElement): boolean {
  if (e.key !== 'Tab' || e.metaKey || e.ctrlKey || e.altKey) return false
  const cell = cellAtCaret(root)
  const table = cell?.closest('table') as HTMLTableElement | null
  if (!cell || !table) return false
  e.preventDefault()
  const cells = ownCells(table)
  const i = cells.indexOf(cell)
  let to: Element | undefined = cells[i + (e.shiftKey ? -1 : 1)]
  if (!to && !e.shiftKey && cell.parentElement instanceof HTMLTableRowElement) to = rowAfter(cell.parentElement).cells[0]
  if (to) caretInto(to, true)
  return true
}

const CELL_CSS = 'border:1px solid #9ca3af;padding:4px 8px;vertical-align:top'

/** A new empty table at the caret, with a line after it to carry on writing. */
export function insertTable(root: HTMLElement, rows: number, cols: number) {
  const r = Math.min(20, Math.max(1, Math.floor(rows))), c = Math.min(8, Math.max(1, Math.floor(cols)))
  const row = `<tr>${`<td style="${CELL_CSS}"><br></td>`.repeat(c)}</tr>`
  // A marker finds the new table again: insertHTML does not say where it put it.
  insertClean(root, `<table cellspacing="0" data-rt-new="1" style="border-collapse:collapse"><tbody>${row.repeat(r)}</tbody></table><div><br></div>`)
  const table = root.querySelector<HTMLTableElement>('table[data-rt-new]')
  if (!table) return
  table.removeAttribute('data-rt-new')
  const first = ownCells(table)[0]
  if (first) caretInto(first, false)
}

export type TableAction = 'row' | 'delete-row' | 'col' | 'delete-col' | 'delete'

/** A new empty cell beside `c`, in the same row: the same kind of cell with the
 *  same look (a header row's new cell is a header cell), and none of its words. */
function cellAfter(c: HTMLTableCellElement): HTMLTableCellElement {
  const cell = document.createElement(c.tagName === 'TH' ? 'th' : 'td')
  cell.style.cssText = c.style.cssText
  if (cell.style.borderTopWidth || cell.style.borderLeftWidth || cell.style.borderBottomWidth || cell.style.borderRightWidth) { if (!cell.style.borderStyle) cell.style.borderStyle = 'solid' }
  cell.appendChild(document.createElement('br'))
  c.after(cell)
  return cell
}

/** Add a row under the caret's or a column to its right, delete that row or
 *  that column, or delete the whole table. */
export function tableAction(root: HTMLElement, action: TableAction): boolean {
  const cell = cellAtCaret(root)
  const table = cell?.closest('table') as HTMLTableElement | null
  const row = cell?.parentElement
  if (!cell || !table || !(row instanceof HTMLTableRowElement)) return false
  if (action === 'row') { caretInto(rowAfter(row).cells[0], false); return true }
  const rows = [...table.rows].filter((x) => x.closest('table') === table)
  // A column is the cell at the caret's place in every row (a row with fewer
  // cells, one that spans columns, gives its last).
  const at = cell.cellIndex
  if (action === 'col') {
    let mine: HTMLTableCellElement | null = null
    for (const r of rows) {
      const c = r.cells[Math.min(at, r.cells.length - 1)]
      if (!c) continue
      const made = cellAfter(c)
      if (r === row) mine = made
    }
    if (mine) caretInto(mine, false)
    return true
  }
  if (action === 'delete-col' && rows.some((r) => r.cells.length > 1)) {
    for (const r of rows) { if (r.cells.length > 1 && r.cells[at]) r.cells[at].remove() }
    const stay = row.cells[Math.min(at, row.cells.length - 1)]
    if (stay) caretInto(stay, false)
    return true
  }
  if (action === 'delete-row' && rows.length > 1) {
    const i = rows.indexOf(row)
    const stay = rows[i + 1] ?? rows[i - 1]
    row.remove()
    if (stay?.cells[0]) caretInto(stay.cells[0], false)
    return true
  }
  // The last row going, or the table itself: the caret lands on the line after it.
  let after = table.nextSibling
  if (!(after instanceof HTMLElement)) { const line = document.createElement('div'); line.appendChild(document.createElement('br')); table.after(line); after = line }
  table.remove()
  caretInto(after as Element, false)
  return true
}
