'use client'

// Search across every lead of this desk: a name, an email address, a phone
// number typed any way, or words from the enquiry. Opened from the rail or
// with Cmd/Ctrl-K. /api/search only returns leads the signed-in member could
// open, so a result is never a way to learn that another site exists.

import { useEffect, useRef, useState } from 'react'
import { MessageSquare, Search as SearchIcon, X } from 'lucide-react'
import { formatDateTime } from '@/lib/datetime'
import { CRM_STAGE_LABEL, isCrmStage } from '@/lib/crm'
import { Chip, postJson, short as shortName } from './ui'

interface Hit {
  id: string; siteId: string; siteName: string; name: string; email: string | null; phone: string | null
  kind: 'chat' | 'quote' | 'checkout'; matchedOn: 'name' | 'email' | 'phone' | 'enquiry' | 'site'; snippet: string | null; at: string | null
  /** Leads of the same person share a group number. */
  group?: number
}
const KIND_LABEL: Record<Hit['kind'], string> = { chat: 'Chat', quote: 'Quote form', checkout: 'Checkout' }
const MIN = 2

export default function SearchPalette({ onClose, openLead, openChat }: {
  onClose: () => void
  openLead: (recordId: string) => void
  openChat: (sessionId: string, hint: { site_id: string; site_name: string; last_at: string }) => void
}) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  // The term the matches in `hits` were found for. While it differs from what
  // is typed, the list is the answer to an older question and is not shown, so
  // Enter can never open a lead the person is no longer looking for.
  const [hitsFor, setHitsFor] = useState('')
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle')
  const [truncated, setTruncated] = useState(false)
  // Where each match has got to and whose it is, fetched after the matches so a
  // slow answer never holds the list back.
  const [stages, setStages] = useState<Record<string, { stage: string; owner: string | null }>>({})
  const [cursor, setCursor] = useState(0)
  const input = useRef<HTMLInputElement | null>(null)
  const list = useRef<HTMLUListElement | null>(null)

  useEffect(() => { input.current?.focus() }, [])

  // One request per pause in typing; an answer to an older term is dropped.
  useEffect(() => {
    const term = q.trim()
    if (term.length < MIN) return
    const ctl = new AbortController()
    const t = setTimeout(async () => {
      setState('busy')
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctl.signal })
        const data = res.ok ? await res.json().catch(() => null) : null
        if (ctl.signal.aborted) return
        if (!data) { setState('failed'); setHits([]); setHitsFor(term); return }
        const found: Hit[] = Array.isArray(data.hits) ? data.hits : []
        setHits(found)
        setHitsFor(term)
        setTruncated(data.truncated === true)
        setCursor(0)
        setState('done')
        if (found.length > 0) {
          const more = await fetch('/api/search/state', { ...postJson({ ids: found.map((h) => h.id) }), signal: ctl.signal }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
          if (!ctl.signal.aborted && more?.state) setStages(more.state)
        }
      } catch {
        if (!ctl.signal.aborted) { setState('failed'); setHits([]); setHitsFor(term) }
      }
    }, 250)
    return () => { clearTimeout(t); ctl.abort() }
  }, [q])

  useEffect(() => { list.current?.querySelector<HTMLElement>('[data-on="1"]')?.scrollIntoView({ block: 'nearest' }) }, [cursor])

  const term = q.trim()
  const short = term.length < MIN
  // Typed, but not answered yet: the pause before the request and the request itself.
  const waiting = !short && hitsFor !== term
  const shown = short || waiting ? [] : hits
  const groupSize = new Map<number, number>()
  for (const h of shown) if (typeof h.group === 'number') groupSize.set(h.group, (groupSize.get(h.group) ?? 0) + 1)
  const go = (h: Hit) => { onClose(); openLead(h.id) }
  const goChat = (h: Hit) => { onClose(); openChat(h.id, { site_id: h.siteId, site_name: h.siteName, last_at: h.at ?? new Date().toISOString() }) }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return }
    if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(shown.length - 1, c + 1)); return }
    if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)); return }
    // With matches on screen these jump to the first and the last one; with none they are left to the text box.
    if (e.key === 'Home' && shown.length) { e.preventDefault(); setCursor(0); return }
    if (e.key === 'End' && shown.length) { e.preventDefault(); setCursor(shown.length - 1); return }
    if (e.key === 'Enter' && shown[cursor]) { e.preventDefault(); go(shown[cursor]) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4" role="dialog" aria-modal="true" aria-label="Search leads" onKeyDown={onKey}>
      <button type="button" aria-label="Close search" className="absolute inset-0 bg-[#2f3941]/30 cursor-default" onClick={onClose} />
      <div className="relative w-full max-w-[620px] rounded-lg border border-[#d8dcde] bg-white shadow-xl overflow-hidden">
        <div className="flex items-center gap-2 px-3 h-12 border-b border-[#d8dcde]">
          <SearchIcon size={16} className="text-[#87929d]" aria-hidden />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search leads by name, email, phone or enquiry"
            aria-label="Search leads" role="combobox" aria-expanded={shown.length > 0} aria-controls="zd-search-results" aria-autocomplete="list"
            aria-activedescendant={shown[cursor] ? `zd-search-hit-${cursor}` : undefined}
            className="flex-1 bg-transparent outline-none text-[14px] placeholder:text-[#87929d]" />
          <button type="button" onClick={onClose} aria-label="Close search" className="w-7 h-7 rounded flex items-center justify-center text-[#68737d] hover:bg-[#e9ebed]"><X size={15} /></button>
        </div>
        <div className="max-h-[56vh] overflow-y-auto [scrollbar-width:thin]">
          {short && <p className="px-4 py-5 text-[13px] text-[#68737d]">Type at least {MIN} characters. A phone number can be typed with or without spaces or the country code.</p>}
          {waiting && <p role="status" className="px-4 py-5 text-[13px] text-[#68737d]">Searching…</p>}
          {!short && !waiting && state === 'failed' && <p role="alert" className="px-4 py-5 text-[13px] text-[#cc3340]">The search did not work. Try again in a moment.</p>}
          {!short && !waiting && state === 'done' && shown.length === 0 && <p className="px-4 py-5 text-[13px] text-[#68737d]">No lead matches &ldquo;{term}&rdquo;.</p>}
          {shown.length > 0 && (
            <ul ref={list} id="zd-search-results" role="listbox" aria-label="Matching leads">
              {shown.map((h, i) => (
                <li key={h.id} id={`zd-search-hit-${i}`} role="option" aria-selected={i === cursor} data-on={i === cursor ? '1' : undefined}
                  onMouseEnter={() => setCursor(i)} onClick={() => go(h)}
                  className={`px-4 py-2.5 flex items-start gap-3 border-b border-[#e9ebed] cursor-pointer ${i === cursor ? 'bg-[#edf7ff]' : ''}`}>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-medium text-[#2f3941]">{h.name}</span>
                      <Chip tone={h.kind === 'chat' ? 'blue' : 'grey'}>{KIND_LABEL[h.kind]}</Chip>
                      {stages[h.id] && <Chip tone={stages[h.id].stage === 'won' ? 'green' : stages[h.id].stage === 'lost' ? 'red' : 'grey'}>{isCrmStage(stages[h.id].stage) ? CRM_STAGE_LABEL[stages[h.id].stage as keyof typeof CRM_STAGE_LABEL] : stages[h.id].stage}</Chip>}
                      {typeof h.group === 'number' && (groupSize.get(h.group) ?? 1) > 1 && <span title="The same person appears as more than one lead"><Chip tone="amber">{groupSize.get(h.group)} leads</Chip></span>}
                    </span>
                    <span className="block truncate text-[12px] text-[#68737d]">{[h.email, h.phone, h.siteName, stages[h.id] ? (stages[h.id].owner ? shortName(stages[h.id].owner) : 'Unassigned') : ''].filter(Boolean).join(' · ')}</span>
                    {h.snippet && <span className="block truncate text-[12px] text-[#49545c]">{h.snippet}</span>}
                    <span className="block text-[11px] text-[#87929d]">Matched on {h.matchedOn}{h.at ? ` · ${formatDateTime(h.at)}` : ''}</span>
                  </span>
                  {h.kind === 'chat' && !h.id.startsWith('quote-') && (
                    <button type="button" onClick={(e) => { e.stopPropagation(); goChat(h) }} title="Open the conversation in Chats"
                      className="shrink-0 mt-0.5 h-7 px-2 rounded-md border border-[#d8dcde] bg-white text-[12px] text-[#2f3941] inline-flex items-center gap-1 hover:bg-[#f8f9f9]"><MessageSquare size={13} aria-hidden />Chat</button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {truncated && shown.length > 0 && <p className="px-4 py-2 text-[12px] text-[#68737d]">Showing the closest matches. Type more to narrow it down.</p>}
        </div>
        <p className="px-4 py-2 border-t border-[#e9ebed] bg-[#f8f9f9] text-[11px] text-[#68737d]">Enter opens the record · Up and Down move · Home and End jump to the first and last · Esc closes</p>
      </div>
    </div>
  )
}
