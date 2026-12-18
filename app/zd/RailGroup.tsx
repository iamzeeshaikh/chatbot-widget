'use client'

// A grouped entry on the icon rail (owner, 18 Dec 2026: the rail had grown to
// eighteen buttons; group them like WizPack's header). The group button looks
// like every other rail button; its entries open in a panel to the right.
// Every entry is a real <a href="#..."> and stays in the DOM while closed
// (`hidden`), so middle-click and "open in new tab" keep working. The panel is
// `position: fixed` because the rail scrolls and would clip it.
// Keyboard: Enter/Space/ArrowRight/ArrowDown opens and focuses the first entry,
// arrows and Home/End move, Escape (or ArrowLeft) closes back to the button.

import { useEffect, useId, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'

export interface RailGroupItem {
  href: string
  label: string
  title?: string
  icon: React.ReactNode
  /** The same icon at rail size, for a group that ends up with one entry. */
  railIcon?: React.ReactNode
  active?: boolean
  onClick: () => void
}

export default function RailGroup({ icon, text, label, items }: { icon: React.ReactNode; text: string; label: string; items: RailGroupItem[] }) {
  const [open, setOpen] = useState(false)
  const [top, setTop] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const id = useId()
  const active = items.some((it) => it.active)

  const openMenu = (focusFirst: boolean) => {
    const b = btnRef.current?.getBoundingClientRect()
    if (b) {
      const h = 44 * items.length + 12
      setTop(Math.max(8, Math.min(b.top, window.innerHeight - h - 8)))
    }
    setOpen(true)
    if (focusFirst) requestAnimationFrame(() => panelRef.current?.querySelector<HTMLAnchorElement>('a')?.focus())
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setOpen(false) }
    const onScroll = (e: Event) => { if (!(panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target))) setOpen(false) }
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
    if (e.key === 'Escape' || e.key === 'ArrowLeft') { e.preventDefault(); setOpen(false); btnRef.current?.focus(); return }
    if (e.key === 'ArrowDown') { e.preventDefault(); links[(i + 1) % links.length]?.focus(); return }
    if (e.key === 'ArrowUp') { e.preventDefault(); links[(i - 1 + links.length) % links.length]?.focus(); return }
    if (e.key === 'Home') { e.preventDefault(); links[0]?.focus(); return }
    if (e.key === 'End') { e.preventDefault(); links[links.length - 1]?.focus(); return }
    if (e.key === 'Tab') setOpen(false)
  }

  const on = active || open
  return (
    <div ref={wrapRef} className="shrink-0">
      <button ref={btnRef} type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={id} title={label} aria-label={label}
        data-railgroup={text}
        onClick={() => (open ? setOpen(false) : openMenu(false))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || ((e.key === 'Enter' || e.key === ' ') && !open)) { e.preventDefault(); openMenu(true) }
          else if (e.key === 'Escape' && open) { e.preventDefault(); setOpen(false) }
        }}
        className={`relative w-[72px] shrink-0 py-[3px] [@media(min-height:1000px)]:py-2 flex flex-col items-center gap-0.5 [@media(min-height:1000px)]:gap-1 rounded-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${on ? 'bg-[#17494d] text-white' : 'text-[#c3d6d7] hover:bg-[#17494d] hover:text-white'}`}>
        {icon}
        <span className="text-[11px] leading-none font-medium inline-flex items-center">{text}<ChevronRight size={11} strokeWidth={2.5} aria-hidden className="-mr-2" /></span>
      </button>
      <div ref={panelRef} id={id} role="menu" aria-label={text} hidden={!open} onKeyDown={onPanelKey} style={{ top }}
        className="fixed left-[92px] z-50 w-[230px] rounded-lg border border-[#d8dcde] bg-white py-1.5 shadow-lg">
        <p className="px-3 pt-0.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#68737d]" aria-hidden>{text}</p>
        {items.map((it) => (
          <a key={it.href} href={it.href} role="menuitem" title={it.title} aria-current={it.active ? 'page' : undefined}
            onClick={(e) => {
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
              e.preventDefault(); setOpen(false); it.onClick()
            }}
            className={`flex items-center gap-2.5 h-10 px-3 text-[13px] outline-none hover:bg-[#f8f9f9] focus-visible:bg-[#edf7ff] ${it.active ? 'font-semibold text-[#17494d] bg-[#e9f4f3]' : 'text-[#2f3941]'}`}>
            <span className="shrink-0 text-[#68737d]" aria-hidden>{it.icon}</span>
            <span className="truncate">{it.label}</span>
          </a>
        ))}
      </div>
    </div>
  )
}
