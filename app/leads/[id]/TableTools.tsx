'use client'

// The table button of the formatted message box (lib/richtabledom.ts does the
// work). Outside a table it offers a grid to pick "rows x columns" from; with
// the caret in a table it also adds or deletes a row or a column, or deletes
// the table. Everything is onMouseDown + preventDefault, like the buttons beside
// it: a click would move focus out of the message and lose the caret.

import { useEffect, useRef, useState } from 'react'
import { Table } from 'lucide-react'
import { cellAtCaret, insertTable, tableAction, type TableAction } from '@/lib/richtabledom'

const ROWS = 5, COLS = 5

export default function TableTools({ getRoot, onChanged, btn }: {
  getRoot: () => HTMLElement | null
  onChanged: () => void
  btn: string
}) {
  const [open, setOpen] = useState(false)
  const [inTable, setInTable] = useState(false)
  const [hover, setHover] = useState({ r: 0, c: 0 })
  const host = useRef<HTMLSpanElement | null>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (host.current && !host.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc, true) }
  }, [open])

  const down = (fn: () => void) => (e: React.MouseEvent) => { e.preventDefault(); fn() }
  function toggle() {
    const root = getRoot()
    setInTable(!!root && !!cellAtCaret(root))
    setHover({ r: 0, c: 0 })
    setOpen((v) => !v)
  }
  function add(r: number, c: number) {
    const root = getRoot()
    setOpen(false)
    if (!root) return
    insertTable(root, r, c)
    onChanged()
  }
  function act(a: TableAction) {
    const root = getRoot()
    setOpen(false)
    if (root && tableAction(root, a)) onChanged()
  }

  const row = 'flex w-full items-center px-3 py-1.5 text-left text-xs text-gray-800 hover:bg-gray-100 whitespace-nowrap'
  return (
    <span ref={host} className="relative inline-flex">
      <button type="button" className={btn} title="Table" aria-label="Table" aria-haspopup="menu" aria-expanded={open} data-table-menu
        onMouseDown={down(toggle)}><Table size={14} strokeWidth={2.5} aria-hidden /></button>
      {open && (
        <div className="absolute left-0 top-full mt-1 z-30 rounded-lg border border-gray-300 bg-white shadow-lg py-1 w-[190px]" role="menu" aria-label="Table">
          {inTable && (
            <>
              <button type="button" role="menuitem" className={row} data-table-act="row" onMouseDown={down(() => act('row'))}>Add a row below</button>
              <button type="button" role="menuitem" className={row} data-table-act="col" onMouseDown={down(() => act('col'))}>Add a column to the right</button>
              <button type="button" role="menuitem" className={row} data-table-act="delete-row" onMouseDown={down(() => act('delete-row'))}>Delete this row</button>
              <button type="button" role="menuitem" className={row} data-table-act="delete-col" onMouseDown={down(() => act('delete-col'))}>Delete this column</button>
              <button type="button" role="menuitem" className={`${row} text-red-700`} data-table-act="delete" onMouseDown={down(() => act('delete'))}>Delete the table</button>
              <div className="my-1 border-t border-gray-200" aria-hidden />
            </>
          )}
          <p className="px-3 pt-1 text-[11px] text-gray-500">{hover.r ? `Insert a table: ${hover.r} × ${hover.c}` : 'Insert a table'}</p>
          <div className="px-3 py-2 grid gap-1" style={{ gridTemplateColumns: `repeat(${COLS}, 1fr)` }} onMouseLeave={() => setHover({ r: 0, c: 0 })}>
            {Array.from({ length: ROWS * COLS }, (_, i) => {
              const r = Math.floor(i / COLS) + 1, c = (i % COLS) + 1
              const lit = r <= hover.r && c <= hover.c
              return (
                <button key={i} type="button" role="menuitem" title={`${r} × ${c}`} aria-label={`${r} rows, ${c} columns`} data-table-size={`${r}x${c}`}
                  onMouseEnter={() => setHover({ r, c })} onMouseDown={down(() => add(r, c))}
                  className={`h-5 rounded-sm border ${lit ? 'bg-blue-200 border-blue-500' : 'bg-white border-gray-300'}`} />
              )
            })}
          </div>
          <p className="px-3 pb-1 text-[11px] text-gray-500">Tab moves to the next cell.</p>
        </div>
      )}
    </span>
  )
}
