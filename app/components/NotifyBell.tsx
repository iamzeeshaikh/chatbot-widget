'use client'

// The bell in the top bar (packaging + ZeeDesk, ported from WizPack 20 Dec
// 2026): the alerts sent to me in the last week, with an unread count
// (lib/notifycore.ts). Every alert a member is pushed (lib/push.ts
// sendPushToMember) is listed here too, so one that was dismissed, or never
// shown because push is off on this device, is not lost.
//
// Renders NOTHING on the sports dashboard or a signed-out tab: the workspace is
// read from the zee-auth cookie after mount (lib/clientworkspace.ts), so sports
// markup is exactly what it was. Asks /api/notifications on mount, once a minute
// while the tab is visible, when the tab comes back, and when the panel opens.
// The button is a fixed 32px and the count sits on top of it, so nothing beside
// it moves when the number arrives or changes.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Bell } from 'lucide-react'
import { timeAgo } from '@/lib/datetime'
import { badgeText, isRead, markAllRead, markOneRead, mergeMarks, NO_MARK, unreadCount, withLocalMark, type NotifyItem, type ReadMark } from '@/lib/notifycore'
import { browserIsPackagingKind } from '@/lib/clientworkspace'

const POLL_MS = 60_000
const noSubscribe = () => () => {}

export default function NotifyBell({ variant = 'bar' }: { variant?: 'bar' | 'rail' }) {
  // The server cannot read the cookie's workspace: false there and on the
  // hydrating render, the cookie's answer after that.
  const packagingKind = useSyncExternalStore(noSubscribe, browserIsPackagingKind, () => false)
  const [refused, setRefused] = useState(false)
  const on = packagingKind && !refused
  const [items, setItems] = useState<NotifyItem[] | null>(null)
  const [open, setOpen] = useState(false)
  const markRef = useRef<ReadMark>(NO_MARK)
  const wrap = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const stopped = useRef(false)

  const pull = useCallback(async () => {
    if (stopped.current) return
    try {
      const r = await fetch('/api/notifications', { cache: 'no-store' })
      // Signed out, or a workspace without the bell: stop asking.
      if (r.status === 401 || r.status === 403) { stopped.current = true; setRefused(true); return }
      if (!r.ok) return
      const j = await r.json() as { items?: NotifyItem[] }
      if (!Array.isArray(j.items)) return
      setItems(withLocalMark(j.items.filter((x) => x && typeof x.id === 'string' && typeof x.title === 'string'), markRef.current))
    } catch { /* offline: keep the last list */ }
  }, [])

  useEffect(() => {
    if (!on) return
    void pull()
    const iv = setInterval(() => { if (!document.hidden) void pull() }, POLL_MS)
    const onShow = () => { if (!document.hidden) void pull() }
    document.addEventListener('visibilitychange', onShow)
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', onShow) }
  }, [on, pull])

  useEffect(() => { if (open) void pull() }, [open, pull])

  // Close on a click outside or Escape.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus() } }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  /** One alert opened (id) or "Mark all as read" (null). Shown at once; saved in the background. */
  const markRead = (id: string | null) => {
    const list = items ?? []
    const upTo = [new Date().toISOString(), ...list.map((x) => x.at)].sort().pop()!
    const mark = id ? markOneRead(markRef.current, id) : mergeMarks(markRef.current, markAllRead(upTo))
    markRef.current = mark
    setItems((cur) => (cur ? cur.map((it) => (it.read || !isRead(mark, it) ? it : { ...it, read: true })) : cur))
    void fetch('/api/notifications', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify(id ? { read: id } : { all: true }),
    }).catch(() => {})
  }

  if (!on) return null
  const list = items ?? []
  const unread = unreadCount(list)
  const label = unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'

  const panel = open && (
    <div role="dialog" aria-label="Notifications" data-testid="notify-panel"
      className={`${variant === 'rail' ? 'fixed left-[92px] top-16' : 'absolute right-0 top-full mt-1.5'} z-50 w-[340px] max-w-[92vw] overflow-hidden rounded-lg border border-gray-200 bg-white text-left shadow-lg`}>
      <div className="flex items-center gap-2 border-b border-gray-200 px-3 py-2">
        <b className="text-[13px] text-gray-900">Notifications</b>
        <button type="button" disabled={unread === 0} onClick={() => markRead(null)}
          className="ml-auto rounded px-1.5 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-gray-100 disabled:text-gray-400 disabled:hover:bg-transparent">Mark all as read</button>
      </div>
      {items === null ? (
        <p className="px-3 py-4 text-[12px] text-gray-500">Loading…</p>
      ) : list.length === 0 ? (
        <p className="px-3 py-4 text-[12px] text-gray-500">Nothing yet. Alerts sent to you are listed here for a week.</p>
      ) : (
        <ul className="max-h-[60vh] overflow-y-auto [scrollbar-width:thin]">
          {list.map((it) => (
            <li key={it.id} className="border-b border-gray-100 last:border-b-0">
              <a href={it.url}
                onClick={(e) => {
                  if (!it.read) markRead(it.id)
                  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                  setOpen(false)
                }}
                onAuxClick={() => { if (!it.read) markRead(it.id) }}
                className={`flex gap-2 px-3 py-2 hover:bg-gray-50 ${it.read ? '' : 'bg-blue-50/60'}`}>
                <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${it.read ? 'bg-transparent' : 'bg-blue-600'}`} />
                <span className="min-w-0 flex-1">
                  <span className={`block text-[12px] leading-snug ${it.read ? 'text-gray-700' : 'font-semibold text-gray-900'}`}>
                    {it.title}{!it.read && <span className="sr-only"> (unread)</span>}
                  </span>
                  {it.body && <span className="mt-0.5 block text-[11px] leading-snug text-gray-600">{it.body}</span>}
                  <time className="mt-0.5 block text-[10px] text-gray-500" dateTime={it.at}>{timeAgo(it.at)}</time>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )

  if (variant === 'rail') {
    return (
      <div ref={wrap} className="relative">
        <button ref={button} type="button" onClick={() => setOpen((v) => !v)} aria-label={label} title={label}
          aria-haspopup="dialog" aria-expanded={open} data-testid="notify-bell"
          className={`relative w-[72px] shrink-0 py-[3px] [@media(min-height:1000px)]:py-2 flex flex-col items-center gap-0.5 [@media(min-height:1000px)]:gap-1 rounded-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${open ? 'bg-[#17494d] text-white' : 'text-[#c3d6d7] hover:bg-[#17494d] hover:text-white'}`}>
          <Bell size={20} aria-hidden />
          <span className="text-[11px] leading-none font-medium">Alerts</span>
          {unread > 0 && <span aria-hidden className="absolute top-1 right-3 min-w-[16px] h-4 px-1 rounded-full bg-[#e34f32] text-white text-[10px] font-bold leading-4 text-center tabular-nums">{badgeText(unread)}</span>}
        </button>
        {panel}
      </div>
    )
  }

  return (
    <div ref={wrap} className="relative shrink-0">
      <button ref={button} type="button" onClick={() => setOpen((v) => !v)} aria-label={label} title={label}
        aria-haspopup="dialog" aria-expanded={open} data-testid="notify-bell"
        className={`relative inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors outline-none focus-visible:ring-1 focus-visible:ring-gray-500 focus-visible:ring-offset-1 ${open ? 'bg-gray-100 text-gray-900' : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900'}`}>
        <Bell size={16} strokeWidth={1.9} aria-hidden />
        {unread > 0 && (
          <span aria-hidden className="absolute -right-0.5 -top-0.5 min-w-[16px] h-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-4 text-white tabular-nums">{badgeText(unread)}</span>
        )}
      </button>
      {panel}
    </div>
  )
}
