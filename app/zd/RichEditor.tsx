'use client'

// ZeeDesk's formatted-text box, shared by the Inbox composer and the lead
// record's email tab so the two cannot drift.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Bold, ClipboardType, Eraser, Italic, Link2, List, ListOrdered, Underline } from 'lucide-react'
import { BTN_PLAIN, BTN_PRIMARY } from './ui'
import TableTools from '@/app/leads/[id]/TableTools'
import { insertClean, pastedHtml, tableKey } from '@/lib/richtabledom'

// ── The message box: bold, italic, lists, links and tables ──────────────────
//
// It is not a controlled input. Writing innerHTML on every keystroke would
// throw the caret back to the start, so the box is only written to when the
// value arrives from outside (a restored draft). `emitted` tells the two
// apart: whatever was just reported upwards comes back unchanged and is ignored.

export default function RichEditor({ html, onChange, onDropFiles, onDragStateChange, placeholder = 'Write your message' }: {
  html: string
  onChange: (html: string, text: string) => void
  onDropFiles: (files: File[]) => void
  onDragStateChange: (dragging: boolean) => void
  placeholder?: string
}) {
  const box = useRef<HTMLDivElement | null>(null)
  const emitted = useRef('')
  const savedRange = useRef<Range | null>(null)
  // Ctrl/Cmd+Shift+V was just pressed: the paste that follows is plain text.
  const plainUntil = useRef(0)
  const [pasteNote, setPasteNote] = useState('')
  const [linking, setLinking] = useState(false)
  const [linkUrl, setLinkUrl] = useState('')

  useEffect(() => {
    const el = box.current
    if (!el || html === emitted.current || el.innerHTML === html) return
    el.innerHTML = html
  }, [html])

  function emit() {
    const el = box.current
    if (!el) return
    emitted.current = el.innerHTML
    onChange(el.innerHTML, el.innerText)
  }
  function run(cmd: string, value?: string) {
    box.current?.focus()
    document.execCommand(cmd, false, value)
    emit()
  }
  // "Paste as plain text" from the toolbar. Reading the clipboard from a button
  // needs the browser's permission; where it is refused, the keys still work.
  async function pastePlain() {
    const el = box.current
    if (!el) return
    const sel = window.getSelection()
    const r = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null
    const at = r && el.contains(r.commonAncestorContainer) ? r.cloneRange() : null
    try {
      const t = await navigator.clipboard.readText()
      el.focus()
      if (at) { const now = window.getSelection(); now?.removeAllRanges(); now?.addRange(at) }
      if (t) document.execCommand('insertText', false, t)
      setPasteNote('')
      emit()
    } catch {
      setPasteNote(`The browser did not allow reading the clipboard. Press ${/Mac|iPhone|iPad/i.test(navigator.platform) ? '⌘' : 'Ctrl'}+Shift+V in the message instead.`)
    }
  }
  function openLink() {
    // The selection is lost the moment focus moves to the address box, so it is kept here.
    const sel = window.getSelection()
    savedRange.current = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null
    setLinkUrl(''); setLinking(true)
  }
  function applyLink() {
    const url = linkUrl.trim()
    setLinking(false)
    const el = box.current
    if (!url || !el) return
    const href = /^(https?:\/\/|mailto:)/i.test(url) ? url : `https://${url}`
    el.focus()
    const range = savedRange.current
    const sel = window.getSelection()
    if (range && sel) { sel.removeAllRanges(); sel.addRange(range) }
    // With nothing selected the address itself is typed in and then linked.
    if (!range || range.collapsed) {
      document.execCommand('insertText', false, url)
      const after = window.getSelection()
      const node = after?.focusNode
      if (after && node) {
        const r = document.createRange()
        r.setStart(node, Math.max(0, after.focusOffset - url.length))
        r.setEnd(node, after.focusOffset)
        after.removeAllRanges(); after.addRange(r)
      }
    }
    document.execCommand('createLink', false, href)
    emit()
  }

  return (
    <div>
      <div className="flex items-center gap-0.5 px-2 py-1 border-b border-[#e9ebed] bg-[#f8f9f9]" role="toolbar" aria-label="Formatting">
        <ToolButton label="Bold" onAct={() => run('bold')}><Bold size={14} aria-hidden /></ToolButton>
        <ToolButton label="Italic" onAct={() => run('italic')}><Italic size={14} aria-hidden /></ToolButton>
        <ToolButton label="Underline" onAct={() => run('underline')}><Underline size={14} aria-hidden /></ToolButton>
        <span className="w-px h-4 bg-[#d8dcde] mx-1" aria-hidden />
        <ToolButton label="Bulleted list" onAct={() => run('insertUnorderedList')}><List size={14} aria-hidden /></ToolButton>
        <ToolButton label="Numbered list" onAct={() => run('insertOrderedList')}><ListOrdered size={14} aria-hidden /></ToolButton>
        <span className="w-px h-4 bg-[#d8dcde] mx-1" aria-hidden />
        <ToolButton label="Add a link" onAct={openLink}><Link2 size={14} aria-hidden /></ToolButton>
        <TableTools getRoot={() => box.current} onChanged={emit} btn={TOOL_BTN} />
        <span data-paste-plain className="inline-flex"><ToolButton label="Paste as plain text (Ctrl/⌘+Shift+V)" onAct={() => void pastePlain()}><ClipboardType size={14} aria-hidden /></ToolButton></span>
        <ToolButton label="Clear formatting" onAct={() => run('removeFormat')}><Eraser size={14} aria-hidden /></ToolButton>
      </div>
      {pasteNote && <p className="px-3 py-1.5 border-b border-[#e9ebed] bg-[#fff8ed] text-[12px] text-[#703815]" role="status">{pasteNote}</p>}
      {linking && (
        <div className="flex items-center gap-2 px-3 py-2 border-b border-[#e9ebed]">
          <input autoFocus value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="https://example.com" aria-label="Link address"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); applyLink() } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setLinking(false) } }}
            className="flex-1 min-w-0 h-8 px-2.5 rounded-md border border-[#d8dcde] text-[13px] outline-none focus:border-[#1f73b7] placeholder:text-[#87929d]" />
          <button type="button" onClick={applyLink} className={BTN_PRIMARY}>Add link</button>
          <button type="button" onClick={() => setLinking(false)} className={BTN_PLAIN}>Cancel</button>
        </div>
      )}
      <div ref={box} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label="Message"
        data-placeholder={placeholder}
        onInput={emit}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'v') plainUntil.current = Date.now() + 1500
          if (box.current && tableKey(e, box.current)) emit()
        }}
        // Paste keeps tables, colours, highlights and lists (lib/pastehtml.ts,
        // then the send sanitiser); Ctrl/Cmd+Shift+V pastes the plain text.
        onPaste={(e) => {
          e.preventDefault()
          const plain = Date.now() < plainUntil.current
          plainUntil.current = 0
          const rich = plain ? '' : pastedHtml(e.clipboardData)
          if (rich && box.current) insertClean(box.current, rich)
          else document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
          emit()
        }}
        onDragOver={(e) => { e.preventDefault(); onDragStateChange(true) }}
        onDragLeave={() => onDragStateChange(false)}
        onDrop={(e) => { e.preventDefault(); onDragStateChange(false); onDropFiles([...e.dataTransfer.files]) }}
        className="min-h-[110px] max-h-[32vh] overflow-y-auto px-3 py-2.5 text-[14px] leading-[1.55] text-[#2f3941] outline-none empty:before:content-[attr(data-placeholder)] empty:before:text-[#87929d] [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_a]:text-[#1f73b7] [&_a]:underline [&_table]:max-w-full [&_table]:my-1 [&_td]:min-w-[28px] [&_th]:min-w-[28px] [&_s]:line-through [scrollbar-width:thin]" />
    </div>
  )
}

const TOOL_BTN = 'w-7 h-7 inline-flex items-center justify-center rounded text-[#49545c] hover:bg-[#e9ebed] outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40'

// onMouseDown with preventDefault, not onClick: a click would move focus out
// of the message first and lose the selection the command acts on.
function ToolButton({ label, onAct, children }: { label: string; onAct: () => void; children: ReactNode }) {
  return (
    <button type="button" title={label} aria-label={label}
      onMouseDown={(e) => { e.preventDefault(); onAct() }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onAct() } }}
      className={TOOL_BTN}>{children}</button>
  )
}
