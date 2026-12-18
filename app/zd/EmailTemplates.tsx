'use client'
// Templates in ZeeDesk's email box (lib/emailtemplates.ts; the packaging
// dashboard has the same panel in app/leads/[id]/EmailTemplates.tsx): pick one
// to fill the message, or save what is written as a template of your own (an
// admin may save it for everyone on this desk).
//
// The list is fetched when the panel is first opened, not with every composer.
import { useCallback, useState } from 'react'
import { FileText, Loader2, Trash2, X } from 'lucide-react'
import { TEMPLATE_VARS, TEMPLATE_VAR_HELP, templateProblem, type EmailTemplate } from '@/lib/emailtemplates'

export default function EmailTemplates({ subject, body, html, onUse }: {
  /** What is in the composer now: what "Save as a template" saves. */
  subject: string
  body: string
  /** The formatted copy of the message, saved with the template so a table or a colour comes back with it. */
  html?: string
  /** The agent picked one. The composer fills the placeholders and the boxes. */
  onUse: (t: EmailTemplate) => void
}) {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<EmailTemplate[] | null>(null)
  const [canShare, setCanShare] = useState(false)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState('')
  const [shared, setShared] = useState(false)

  const load = useCallback(async () => {
    setBusy('load'); setErr('')
    try {
      const r = await fetch('/api/email-templates')
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) { setErr(j?.error ?? 'Templates could not be loaded.'); return }
      setList(j.templates); setCanShare(j.canShare === true); setNote(j.warning ?? '')
    } catch { setErr('Templates could not be loaded. Check your connection and try again.') } finally { setBusy('') }
  }, [])

  const toggle = () => { const next = !open; setOpen(next); if (next && !list) void load() }

  async function save() {
    const draft = { name: name.trim(), subject: subject.trim(), body: body.trim() }
    const problem = templateProblem(draft)
    if (problem) { setErr(problem); return }
    setBusy('save'); setErr('')
    try {
      const r = await fetch('/api/email-templates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...draft, ...(html ? { html } : {}), shared: canShare && shared }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) { setErr(j?.error ?? 'The template could not be saved.'); return }
      setList(j.templates); setSaving(false); setName(''); setShared(false)
      setNote(`Saved "${draft.name}" ${canShare && shared ? 'for everyone' : 'as your own template'}.`)
    } catch { setErr('The template could not be saved. Check your connection and try again.') } finally { setBusy('') }
  }

  async function remove(t: EmailTemplate) {
    const ask = t.scope === 'shared' ? `Remove "${t.name}" for everyone on this desk?` : `Delete your template "${t.name}"?`
    if (!window.confirm(ask)) return
    setBusy(`del:${t.id}`); setErr('')
    try {
      const r = await fetch(`/api/email-templates?id=${encodeURIComponent(t.id)}`, { method: 'DELETE' })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) { setErr(j?.error ?? 'The template could not be removed.'); return }
      setList(j.templates); setNote(`Removed "${t.name}".`)
    } catch { setErr('The template could not be removed. Check your connection and try again.') } finally { setBusy('') }
  }

  const btn = 'inline-flex items-center gap-1 text-[11px] font-medium text-[#2f3941] px-2 py-1 rounded-md border border-[#d8dcde] bg-white hover:bg-[#f8f9f9] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7] disabled:opacity-50'
  const group = (title: string, items: EmailTemplate[], canRemove: boolean) => items.length > 0 && (
    <div role="group" aria-label={title} className="space-y-1">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#68737d]">{title}</p>
      <ul className="space-y-1">
        {items.map((t) => (
          <li key={t.id} className="flex items-start gap-1">
            <button type="button" disabled={!!busy} onClick={() => { onUse(t); setOpen(false); setSaving(false) }}
              title={`${t.subject ? `Subject: ${t.subject}\n\n` : ''}${t.body}`}
              className="flex-1 min-w-0 text-left px-2 py-1.5 rounded-md hover:bg-[#f3f4f5] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]">
              <span className="block text-xs font-semibold text-[#2f3941]">{t.name}</span>
              <span className="block text-[11px] text-[#68737d] truncate">{t.body.replace(/\s+/g, ' ').slice(0, 140)}</span>
            </button>
            {canRemove && (
              <button type="button" disabled={!!busy} onClick={() => void remove(t)}
                aria-label={`Remove the template ${t.name}`} title={t.scope === 'shared' ? 'Remove for everyone' : 'Delete'}
                className="shrink-0 p-1.5 rounded-md text-[#87929d] hover:text-[#cc3340] hover:bg-[#fff0f1] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]">
                {busy === `del:${t.id}` ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <Trash2 size={12} strokeWidth={1.75} aria-hidden />}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )

  return (
    <div className="rounded-lg border border-[#e9ebed] bg-[#f8f9f9]">
      <div className="flex items-center gap-2 px-2 py-1.5">
        <button type="button" onClick={toggle} aria-expanded={open} className={btn}>
          <FileText size={12} strokeWidth={1.75} aria-hidden />Templates
        </button>
        {!open && <span className="text-[11px] text-[#68737d] truncate">Start from a ready-made message, or save this one to use again.</span>}
        {open && (
          <button type="button" onClick={() => setOpen(false)} aria-label="Close templates"
            className="ml-auto p-1 rounded-md text-[#87929d] hover:text-[#2f3941] hover:bg-[#f3f4f5] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]">
            <X size={12} strokeWidth={1.75} aria-hidden />
          </button>
        )}
      </div>
      {open && (
        <div className="px-2 pb-2 space-y-2 max-h-72 overflow-y-auto">
          {busy === 'load' && <p className="text-[11px] text-[#68737d] inline-flex items-center gap-1"><Loader2 size={12} className="animate-spin" aria-hidden />Loading templates…</p>}
          {list && list.length === 0 && <p className="text-[11px] text-[#68737d]">No templates yet. Write a message and save it as one below.</p>}
          {group('For everyone', (list ?? []).filter((t) => t.scope === 'shared'), canShare)}
          {group('Mine', (list ?? []).filter((t) => t.scope === 'mine'), true)}
          {note && <p className="text-[11px] text-[#68737d]" role="status">{note}</p>}
          {err && <p role="alert" className="text-[11px] text-[#cc3340]">{err}</p>}
          {list && !saving && (
            <button type="button" className="text-[11px] font-medium text-[#1f73b7] hover:underline disabled:text-[#87929d] disabled:no-underline"
              disabled={!body.trim()} onClick={() => { setSaving(true); setErr(''); setNote('') }}
              title={body.trim() ? undefined : 'Write the message first'}>
              Save this email as a template…
            </button>
          )}
          {saving && (
            <form className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); void save() }}>
              <div className="flex items-center gap-1.5">
                <input value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} autoFocus aria-label="Template name"
                  placeholder="Name it, e.g. Second follow-up"
                  className="flex-1 min-w-0 text-xs border border-[#d8dcde] rounded-md px-2 py-1 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]" />
                <button type="submit" disabled={busy === 'save' || !name.trim()} className={btn}>
                  {busy === 'save' ? <Loader2 size={12} className="animate-spin" aria-label="Saving" /> : 'Save'}
                </button>
                <button type="button" className="text-[11px] text-[#68737d] hover:text-[#2f3941] px-1.5" onClick={() => { setSaving(false); setErr('') }}>Cancel</button>
              </div>
              {canShare && (
                <label className="flex items-center gap-1.5 text-[11px] text-[#2f3941]">
                  <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> For everyone on this desk (otherwise only you see it)
                </label>
              )}
              <p className="text-[11px] text-[#68737d]">
                Saves the subject and message as they are now. Where a customer&rsquo;s details should go, type{' '}
                {TEMPLATE_VARS.map((v, i) => <span key={v}>{i > 0 ? ', ' : ''}<code title={TEMPLATE_VAR_HELP[v]}>{`{${v}}`}</code></span>)}.
                {' '}A template cannot state a price.
              </p>
            </form>
          )}
        </div>
      )}
    </div>
  )
}
