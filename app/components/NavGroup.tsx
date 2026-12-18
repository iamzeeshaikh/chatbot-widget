'use client'

// A dropdown group for the dashboard's header nav (owner, 18 Dec 2026: the
// bar had grown to sixteen entries; group them like WizPack's header).
//
// Rules this keeps, all from CLAUDE.md "The dashboard header must not move":
// - The button's footprint never changes: same label, same chevron, the
//   active state is the same ::after underline the other tabs use.
// - Every entry is a real <a href> and is in the DOM from first paint (the
//   panel is only `hidden` while closed), so middle-click, Cmd/Ctrl-click and
//   "open in new tab" work exactly as on the flat bar.
// - The nav scrolls horizontally below 2xl, which would clip an absolutely
//   positioned panel, so the panel is `position: fixed` under the button and
//   closes when the page or the nav scrolls.
// Keyboard: Enter/Space/ArrowDown opens and focuses the first entry, arrows
// and Home/End move, Escape closes and returns focus to the button, Tab out
// closes.

import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'

export interface NavGroupItem {
  href: string
  label: string
  title?: string
  /** True when this entry is the page/tab on screen. */
  active?: boolean
  /** Plain left click (no modifier). Should preventDefault and navigate. */
  onPlainClick: (e: React.MouseEvent<HTMLAnchorElement>) => void
}

export default function NavGroup({ label, items, tabClass, onClass, offClass, title }: {
  label: string
  items: NavGroupItem[]
  tabClass: string
  onClass: string
  offClass: string
  title?: string
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const id = useId()
  const active = items.some((it) => it.active)

  const place = () => {
    const b = btnRef.current?.getBoundingClientRect()
    if (!b) return
    const width = 240
    const left = Math.max(8, Math.min(b.left, window.innerWidth - width - 8))
    setPos({ top: b.bottom + 4, left })
  }

  const openMenu = (focusFirst: boolean) => {
    place()
    setOpen(true)
    if (focusFirst) requestAnimationFrame(() => panelRef.current?.querySelector<HTMLAnchorElement>('a')?.focus())
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (wrapRef.current?.contains(t)) return
      setOpen(false)
    }
    const onScroll = (e: Event) => {
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) return
      setOpen(false)
    }
    const onResize = () => setOpen(false)
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [open])

  const onPanelKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const links = Array.from(panelRef.current?.querySelectorAll<HTMLAnchorElement>('a') ?? [])
    const i = links.indexOf(document.activeElement as HTMLAnchorElement)
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); btnRef.current?.focus(); return }
    if (e.key === 'ArrowDown') { e.preventDefault(); links[(i + 1) % links.length]?.focus(); return }
    if (e.key === 'ArrowUp') { e.preventDefault(); links[(i - 1 + links.length) % links.length]?.focus(); return }
    if (e.key === 'Home') { e.preventDefault(); links[0]?.focus(); return }
    if (e.key === 'End') { e.preventDefault(); links[links.length - 1]?.focus(); return }
    if (e.key === 'Tab') setOpen(false)
  }

  return (
    <div ref={wrapRef} className="shrink-0 flex">
      <button ref={btnRef} type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={id} title={title}
        onClick={() => (open ? setOpen(false) : openMenu(false))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || ((e.key === 'Enter' || e.key === ' ') && !open)) { e.preventDefault(); openMenu(true) }
          else if (e.key === 'Escape' && open) { e.preventDefault(); setOpen(false) }
        }}
        data-navgroup={label}
        className={`${tabClass} ${active || open ? onClass : offClass} cursor-pointer`}>
        <span className="truncate">{label}</span>
        <ChevronDown size={14} strokeWidth={2} aria-hidden className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <div ref={panelRef} id={id} role="menu" aria-label={label} hidden={!open} onKeyDown={onPanelKey}
        style={pos ? { top: pos.top, left: pos.left } : undefined}
        className="fixed z-50 w-[240px] max-w-[calc(100vw-16px)] rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
        {items.map((it) => (
          <a key={it.href} href={it.href} role="menuitem" title={it.title} aria-current={it.active ? 'page' : undefined}
            onClick={(e) => {
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
              setOpen(false)
              it.onPlainClick(e)
            }}
            className={`flex items-center gap-2 px-3 py-2 text-[13px] outline-none hover:bg-gray-100 focus-visible:bg-gray-100 ${it.active ? 'font-semibold text-gray-900' : 'text-gray-700'}`}>
            <span className="truncate">{it.label}</span>
          </a>
        ))}
      </div>
    </div>
  )
}
