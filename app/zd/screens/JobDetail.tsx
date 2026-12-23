'use client'

// ZeeDesk: one job. Where it stands, what it needs, the estimate, the
// production form and the conversation between the person who asked for the
// work and the person doing it.
//
//   GET    /api/jobs/[id]              the job, its messages, the team, the customer's brief
//   PATCH  /api/jobs/[id]              save the details, the estimate, the form, or move the status
//   DELETE /api/jobs/[id]              remove the job
//   POST   /api/jobs/[id]/messages     write a message
//   POST   /api/jobs/[id]/production   open the production job of an approved design
//   POST   /api/jobs/[id]/design       Design board: start, send the link, approve, ask for changes
//   GET    /api/logo/[siteId]          the site's logo, on the printed production form
//
// The step line across the top is the whole workflow and the button under it
// is the one next step. Any step can still be picked from the list, because
// real work goes backwards too. The server looks the job up in this member's
// own workspace and nowhere else; an id from anywhere else is "not found".
//
// Design-board jobs (Dec 2026, lib/designflow.ts) move through the Files and
// design link box (app/components/jobs/DesignPanel.tsx, the same one ZeeOps
// shows): the request first, then the files and the link, then the server
// folder. Choosing a name in Assigned to saves at once.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Loader2, Plus, Printer, Save, Send, Trash2 } from 'lucide-react'
import { formatDateTime, timeAgo } from '@/lib/datetime'
import {
  JOB_TRACK_LABEL, JOB_TYPES, JOB_TYPE_LABEL, NEXT_ACTION, ORDER_TYPES,
  blankEstimate, blankProductionItem, jobDesigners, statusesOf, statusLabel, tierMath,
  type Estimate, type EstimateTier, type Job, type JobMessage, type JobStatus, type JobType,
  type ProductionForm, type ProductionItem,
} from '@/lib/jobs'
import type { JobBrief } from '@/lib/jobbrief'
import { JOBS_HREF, jobHref } from '../jobhash'
import { AssignChoices, STATUS_RULE, TypeChip, ZD_SKIN, memberName, rememberBoard, serverSaid, type JobMember } from './Jobs'
import DesignPanel, { type DesignPerms, type RequestFile } from '@/app/components/jobs/DesignPanel'
import ServerFolder from '@/app/components/jobs/ServerFolder'
import { assignOptions } from '@/lib/jobboard'
import { usesDesignFlow, DESIGN_PATCH_STATUSES } from '@/lib/designflow'
import {
  Chip, Empty, LeadLink, Notice, postJson,
  BTN_DANGER, BTN_PLAIN, BTN_PRIMARY, CARD, INPUT, LABEL, TEXTAREA,
  type ZdScreenProps,
} from '../ui'

type Props = ZdScreenProps & { jobId: string }
interface SaleSync { action?: string; paypalNote?: string }

const LINK = 'font-medium text-[#1f73b7] hover:underline outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 rounded'
const SECTION_HEAD = 'text-[14px] font-semibold text-[#2f3941]'
const ICON_BTN = 'w-7 h-7 shrink-0 rounded flex items-center justify-center text-[#68737d] hover:bg-[#e9ebed] hover:text-[#cc3340] outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40'
const usd = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// What the one button says for each step.
const NEXT_LABEL: Partial<Record<JobStatus, string>> = {
  pending: 'Start work',
  in_process: 'Send for verification',
  verification: 'Verified, approve it',
  stock: 'Stock ready, start printing',
  printing: 'Printing done',
  lamination: 'Lamination done',
  die_cutting: 'Die cutting and pasting done',
  packing: 'Mark as shipped',
}

/** What saving a production job did with its tracking number. */
function shippingNote(s: SaleSync | undefined): string {
  if (!s?.action) return ''
  if (s.action === 'updated') {
    const paypal = s.paypalNote ?? ''
    return `The tracking was added to the sale for this lead.${paypal.startsWith('Tracking added') ? ' PayPal has it too.' : paypal.startsWith('PayPal did not') ? ' PayPal did not accept it, so an admin should check the sale.' : ''}`
  }
  if (s.action === 'no-sale') return 'No sale was found for this job, so the tracking stays on the job only.'
  if (s.action === 'error') return 'The tracking could not be added to the sale. An admin should check it.'
  return ''
}

/** A field with its label. The label wraps the control, so they stay tied
 *  together without an id for every one of them. */
function F({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return <label className={`block ${className}`}><span className={LABEL}>{label}</span>{children}</label>
}

// Keyed by the job, so moving from a design job to its production job starts
// clean instead of showing one job's form under the other's title.
export default function JobDetail(props: Props) {
  return <JobView key={props.jobId} {...props} />
}

function JobView({ me, jobId, openLead }: Props) {
  const api = `/api/jobs/${encodeURIComponent(jobId)}`
  const [job, setJob] = useState<Job | null>(null)
  const [draft, setDraft] = useState<Job | null>(null)
  const [messages, setMessages] = useState<JobMessage[]>([])
  const [members, setMembers] = useState<JobMember[]>([])
  const [brief, setBrief] = useState<JobBrief | null>(null)
  const [productionDraft, setProductionDraft] = useState<ProductionForm | null>(null)
  const [contactsHidden, setContactsHidden] = useState(false)
  const [design, setDesign] = useState<DesignPerms | null>(null)
  const [requestFiles, setRequestFiles] = useState<RequestFile[]>([])
  const [designer, setDesigner] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const bottom = useRef<HTMLDivElement | null>(null)
  const myEmail = me.email.toLowerCase()

  useEffect(() => {
    let alive = true
    fetch(api).then(async (r) => {
      const j = await r.json().catch(() => null)
      if (!alive) return
      if (r.status === 401) { window.location.href = '/login'; return }
      if (!r.ok || !j?.job) {
        setLoadError(r.status === 404 ? 'This job was not found. It may have been removed.'
          : r.status === 403 ? serverSaid(j?.error, 'This job is not available on your account.')
          : 'This job could not be loaded. Try again in a moment.')
        return
      }
      setMessages(j.messages ?? []); setMembers(j.members ?? []); setJob(j.job); setDraft(j.job)
      setBrief(j.brief ?? null); setProductionDraft(j.productionDraft ?? null)
      setContactsHidden(!!j.contactsHidden || !!j.jobsOnly)
      setDesign(j.design ?? null); setRequestFiles(Array.isArray(j.requestFiles) ? j.requestFiles : []); setDesigner(!!j.designer)
      rememberBoard((j.job as Job).track)
    }).catch(() => { if (alive) setLoadError('Could not reach the server. Check your connection and try again.') })
    return () => { alive = false }
  }, [api])

  // The conversation refreshes on its own; the form never does, so nobody's
  // typing is overwritten.
  const refreshMessages = useCallback(async () => {
    const r = await fetch(api).catch(() => null)
    if (!r?.ok) return
    const j = await r.json().catch(() => null)
    if (j && Array.isArray(j.messages)) setMessages(j.messages)
    if (j?.design) setDesign(j.design)
  }, [api])
  useEffect(() => { const t = window.setInterval(() => { void refreshMessages() }, 15000); return () => window.clearInterval(t) }, [refreshMessages])
  // Scroll the message list, not the page.
  useEffect(() => { const box = bottom.current?.parentElement; if (box) box.scrollTop = box.scrollHeight }, [messages.length])

  const dirty = useMemo(
    () => JSON.stringify(job) !== JSON.stringify(draft) || (job?.track === 'production' && !job.production && !!productionDraft),
    [job, draft, productionDraft],
  )

  if (!job || !draft) {
    return (
      <main className="flex-1 min-w-0 overflow-y-auto bg-white text-[13px] text-[#2f3941]">
        <div className="px-6 py-5">
          <a href={JOBS_HREF} className={BTN_PLAIN}><ArrowLeft size={15} aria-hidden />All jobs</a>
          <div className="mt-4">
            {loadError ? <Empty text={loadError} /> : (
              <div className="space-y-3" aria-busy="true" aria-label="Loading the job">
                {[0, 1, 2].map((i) => <div key={i} className="h-16 rounded-lg bg-[#e9ebed] animate-pulse" />)}
              </div>
            )}
          </div>
        </div>
      </main>
    )
  }

  /** `all` = the whole form was sent, so the saved job replaces the draft; a
   *  status change alone leaves unsaved typing where it is. */
  async function patch(body: Partial<Job>, all = false): Promise<boolean> {
    setBusy(true); setError(''); setNote('')
    const r = await fetch(api, postJson(body, 'PATCH')).catch(() => null)
    const j = r ? await r.json().catch(() => null) : null
    setBusy(false)
    if (!r) { setError('Could not reach the server. Check your connection and try again.'); return false }
    if (!r.ok || !j?.job) { setError(serverSaid(j?.error, 'That did not save. Try again.')); return false }
    const saved = j.job as Job
    setJob(saved)
    setDraft((d) => (all || !d ? saved : { ...d, ...body, status: saved.status, statusAt: saved.statusAt, updatedAt: saved.updatedAt, updatedBy: saved.updatedBy, ...(saved.designLog ? { designLog: saved.designLog } : {}) }))
    setNote(shippingNote(j.saleSync as SaleSync | undefined))
    return true
  }

  // Choosing a name in "Assigned to" saves at once; if the server refuses, the
  // list goes back to who has the job and the reason shows.
  async function assign(assignee: string) {
    const before = job?.assignee ?? ''
    setDraft((d) => (d ? { ...d, assignee } : d))
    if (assignee === before) return
    if (!(await patch({ assignee }))) setDraft((d) => (d ? { ...d, assignee: before } : d))
    else void refreshMessages()
  }

  async function saveEdits() {
    if (!draft || !job) return
    const { title, type, requirements, assignee, dueAt, estimate } = draft
    // A form filled from the invoice and not saved yet is saved with the first Save.
    const production = draft.production ?? (job.track === 'production' ? productionDraft : null)
    const folder = usesDesignFlow(job) ? { folder: (draft.folder ?? '').trim() } : {}
    await patch({ title, type, requirements, assignee, dueAt, estimate, ...folder, ...(production ? { production } : {}) }, true)
  }

  async function send(e: React.FormEvent) {
    e.preventDefault()
    const body = text.trim()
    if (!body || sending) return
    setSending(true); setError('')
    const r = await fetch(`${api}/messages`, postJson({ body })).catch(() => null)
    const j = r ? await r.json().catch(() => null) : null
    setSending(false)
    if (r?.ok && j?.message) { setText(''); setMessages((m) => [...m, j.message as JobMessage]) }
    else setError(serverSaid(j?.error, 'The message was not sent. Try again.'))
  }

  async function toProduction() {
    setBusy(true); setError('')
    const r = await fetch(`${api}/production`, postJson({})).catch(() => null)
    const j = r ? await r.json().catch(() => null) : null
    setBusy(false)
    // Already in production answers with that job too, so either way it opens.
    if (j?.job?.id) { window.location.hash = jobHref(String(j.job.id)); return }
    setError(serverSaid(j?.error, 'It could not be sent to production. Try again.'))
  }

  async function remove() {
    setBusy(true); setError('')
    const r = await fetch(api, { method: 'DELETE' }).catch(() => null)
    setBusy(false)
    if (r?.ok) { window.location.hash = JOBS_HREF; return }
    setConfirming(false)
    setError('The job could not be removed. Try again.')
  }

  const set = (p: Partial<Job>) => setDraft((d) => (d ? { ...d, ...p } : d))
  const est: Estimate | null = draft.estimate
  const setEst = (p: Partial<Estimate>) => set({ estimate: { ...(est ?? blankEstimate()), ...p } })
  const flow = usesDesignFlow(job)
  // "Changes requested" is a detour, not a step every design passes: shown only while the job is there.
  const steps = statusesOf(job.track).filter((st) => st !== 'changes' || job.status === 'changes')
  const idx = steps.indexOf(job.status)
  // Design board: the Files and design link box moves the job, never a bare status button.
  const next = flow ? undefined : NEXT_ACTION[job.status]
  const stepChoices = flow ? steps.filter((st) => st === job.status || (DESIGN_PATCH_STATUSES as readonly string[]).includes(st)) : steps
  const showStepList = !flow || !!design?.review
  const someoneElses = designer && !!job.assignee && job.assignee.toLowerCase() !== myEmail
  const form = draft.production ?? (job.track === 'production' ? productionDraft : null)
  const canSendToProduction = job.track !== 'production' && job.status === 'approved' && !job.productionJobId
  const designers = jobDesigners(me.workspace)
  const opts = assignOptions(members, designers, job.track)
  const siteName = brief?.site || job.siteId
  // The assignee may have left the team since: keep them in the list so saving
  // the job does not quietly unassign it.
  const assigneeKnown = !draft.assignee || members.some((m) => m.email === draft.assignee)
  const hasBrief = !!brief && (!!brief.text || brief.customerSaid.length > 0 || brief.files.length > 0)

  return (
    <main className="flex-1 min-w-0 min-h-0 h-full flex flex-col bg-white text-[13px] text-[#2f3941]">
      {form && typeof document !== 'undefined' && createPortal(
        <div className="zd-print-root">
          <style dangerouslySetInnerHTML={{ __html: PRINT_CSS }} />
          <ProductionSheet form={form} siteId={job.siteId} siteName={siteName} />
        </div>,
        document.body,
      )}

      <header className="shrink-0 min-h-[60px] px-4 py-2 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[#d8dcde]">
        <a href={JOBS_HREF} className={BTN_PLAIN} onClick={() => rememberBoard(job.track)}><ArrowLeft size={15} aria-hidden />All jobs</a>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-semibold tabular-nums text-[#68737d]">{job.number}</span>
            <TypeChip type={job.type} />
            <h1 className="min-w-0 text-[16px] font-semibold break-words">{job.title}</h1>
          </div>
          <p className="text-[12px] text-[#68737d] truncate">{JOB_TRACK_LABEL[job.track]} board · {statusLabel(job.status, job.track)}</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {confirming ? (
            <>
              <span className="text-[12px] text-[#49545c]">Remove job {job.number}?</span>
              <button type="button" className={BTN_DANGER} disabled={busy} onClick={() => void remove()}>Yes, remove it</button>
              <button type="button" className={BTN_PLAIN} disabled={busy} onClick={() => setConfirming(false)}>Keep it</button>
            </>
          ) : (
            <>
              <button type="button" className={BTN_PLAIN} disabled={busy} onClick={() => setConfirming(true)}><Trash2 size={14} aria-hidden />Remove</button>
              <button type="button" className={dirty ? BTN_PRIMARY : BTN_PLAIN} disabled={!dirty || busy} onClick={() => void saveEdits()}>
                {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Save size={14} aria-hidden />}{dirty ? 'Save changes' : 'Saved'}
              </button>
            </>
          )}
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4">
        {(error || note) && (
          <div className="mb-3 space-y-1">
            <Notice text={error} bad />
            <Notice text={note} />
          </div>
        )}

        {/* Where it stands */}
        <section className={`${CARD} px-4 py-3`} aria-label="Status">
          {someoneElses && (
            <p className={`mb-3 ${ZD_SKIN.note.info}`} role="note">
              This is {memberName(members, job.assignee)}&apos;s job{job.createdBy ? `, asked for by ${memberName(members, job.createdBy)}` : ''}. Ask them before you change anything.
            </p>
          )}
          {designer && !job.assignee && flow && <p className={`mb-3 ${ZD_SKIN.note.info}`} role="note">Nobody has this job yet. Press Start work below and it becomes yours.</p>}
          <ol className="grid gap-2" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }} aria-label="Steps on this board">
            {steps.map((st, i) => (
              <li key={st} className="min-w-0" aria-current={i === idx ? 'step' : undefined} title={statusLabel(st, job.track)}>
                <div className="h-1 rounded-full" style={{ backgroundColor: i <= idx ? STATUS_RULE[job.status] : '#e9ebed' }} />
                <p className={`mt-1 truncate text-[12px] ${i === idx ? 'font-semibold text-[#2f3941]' : i < idx ? 'text-[#49545c]' : 'text-[#87929d]'}`}>{statusLabel(st, job.track)}</p>
              </li>
            ))}
          </ol>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {next && (
              <button type="button" disabled={busy} onClick={() => void patch({ status: next.to })} className={dirty ? BTN_PLAIN : BTN_PRIMARY}>
                {NEXT_LABEL[job.status] ?? next.label}
              </button>
            )}
            {!flow && job.status === 'verification' && (
              <button type="button" disabled={busy} onClick={() => void patch({ status: 'in_process' })} className={BTN_PLAIN}>Needs changes, back to In Process</button>
            )}
            {flow && job.status !== 'approved' && (
              <a href="#" className={LINK} onClick={(e) => { e.preventDefault(); document.getElementById('design')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}>
                {job.status === 'verification' ? 'Review it in Files and design link' : 'Send the design in Files and design link'}
              </a>
            )}
            {canSendToProduction && (
              <button type="button" disabled={busy} onClick={() => void toProduction()} className={dirty ? BTN_PLAIN : BTN_PRIMARY}>Send to production</button>
            )}
            {job.productionJobId && <a href={jobHref(job.productionJobId)} className={LINK}>In production: open the production job</a>}
            {job.sourceJobId && <a href={jobHref(job.sourceJobId)} className={LINK}>Open the approved design job</a>}
            {showStepList && (
              <label className="ml-auto inline-flex items-center gap-1.5 text-[12px] text-[#68737d]">{flow ? 'Put back to' : 'Step'}
                <select value={job.status} disabled={busy} onChange={(e) => void patch({ status: e.target.value as JobStatus })}
                  className="h-8 px-2 rounded-md bg-white border border-[#d8dcde] text-[13px] text-[#2f3941] outline-none focus:border-[#1f73b7] cursor-pointer">
                  {stepChoices.map((st) => <option key={st} value={st}>{statusLabel(st, job.track)}</option>)}
                </select>
              </label>
            )}
            <span className="text-[12px] text-[#68737d]" title={formatDateTime(job.statusAt || job.updatedAt)}>since {timeAgo(job.statusAt || job.updatedAt)}, last change by {memberName(members, job.updatedBy)}</span>
          </div>
          {canSendToProduction && <p className="mt-2 text-[12px] text-[#68737d]">Send to production opens a new job on the Production board with the same customer, requirements and estimate.</p>}
        </section>

        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px] items-start">
          <div className="space-y-4 min-w-0">
            {form && (
              <ProductionEditor form={form} fromDraft={!job.production} contactsHidden={contactsHidden} hasLead={!!job.leadId}
                onChange={(f) => set({ production: f })} onPrint={() => window.print()} />
            )}

            {/* Requirements, then the estimate under them: the estimator reads one while filling the other. */}
            <section className={`${CARD} px-4 py-3 space-y-3`} aria-label="Requirements">
              <h2 className={SECTION_HEAD}>{flow ? 'Request' : 'Requirements'}</h2>
              <F label="Title"><input className={INPUT} value={draft.title} maxLength={160} onChange={(e) => set({ title: e.target.value })} /></F>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <F label="Type">
                  <select className={INPUT} value={draft.type} onChange={(e) => set({ type: e.target.value as JobType })}>
                    {JOB_TYPES.map((t) => <option key={t} value={t}>{JOB_TYPE_LABEL[t]}</option>)}
                  </select>
                </F>
                <F label="Assigned to">
                  <select className={INPUT} value={draft.assignee} disabled={busy} onChange={(e) => void assign(e.target.value)}>
                    <option value="">Unassigned</option>
                    {!assigneeKnown && <option value={draft.assignee}>{memberName(members, draft.assignee)} (no longer on the team)</option>}
                    <AssignChoices opts={opts} />
                  </select>
                </F>
                <F label="Needed by"><input type="date" className={INPUT} value={draft.dueAt} onChange={(e) => set({ dueAt: e.target.value })} /></F>
              </div>
              <p className="text-[12px] text-[#68737d]">
                Asked for by {memberName(members, job.createdBy)} on {formatDateTime(job.createdAt)}
                {job.leadId ? <>. Lead: <LeadLink id={job.leadId} openLead={openLead} className={LINK} title="Open the full record">{job.leadName || 'open the record'}</LeadLink></> : '. Not tied to a lead.'}
              </p>
              <F label="Requirements">
                <textarea className={TEXTAREA} rows={7} value={draft.requirements} maxLength={4000}
                  placeholder="Size, style, material, printing, quantity, links to artwork" onChange={(e) => set({ requirements: e.target.value })} />
              </F>

              {/* A design job shows an estimate only when one was already added (older jobs). */}
              {(!flow || est) && (<>
              <div className="flex items-center border-t border-[#e9ebed] -mx-4 px-4 pt-3">
                <h2 className={SECTION_HEAD}>Estimate</h2>
                {!est && <button type="button" onClick={() => set({ estimate: blankEstimate() })} className={`${BTN_PLAIN} ml-auto`}><Plus size={14} aria-hidden />Add estimate</button>}
              </div>
              {!est
                ? <p className="text-[12px] text-[#68737d]">No estimate on this job yet. Add one to record the specification, the price per quantity and the cost.</p>
                : <EstimateForm est={est} setEst={setEst} />}
              </>)}
            </section>

            {/* Design board: the files and the link come right after the request, then the server folder. */}
            {flow && (
              <DesignPanel job={job} perms={design} files={requestFiles} briefFiles={brief?.files.length ?? 0} nameOf={(e) => memberName(members, e)} me={myEmail} skin={ZD_SKIN}
                postJson={(url, body) => fetch(url, postJson(body))}
                onChanged={(j, p) => {
                  const wasDirty = JSON.stringify(job) !== JSON.stringify(draft)
                  setJob(j); setDraft((d) => (d && wasDirty ? { ...d, status: j.status, statusAt: j.statusAt, updatedAt: j.updatedAt, updatedBy: j.updatedBy, assignee: j.assignee, designLog: j.designLog } : j)); setDesign(p)
                }} />
            )}
            {flow && <ServerFolder saved={job.folder ?? ''} value={draft.folder ?? ''} onChange={(folder) => set({ folder })} skin={ZD_SKIN} />}

            {/* What the customer asked for, with their contact details taken out by the server. */}
            {hasBrief && brief && (
              <section className={`${CARD} px-4 py-3 space-y-3`} aria-label="Customer brief">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <h2 className={SECTION_HEAD}>Customer brief</h2>
                  <span className="text-[12px] text-[#68737d]">{brief.site}. What the customer sent, without their contact details.</span>
                </div>
                {brief.text && <pre className="whitespace-pre-wrap break-words font-sans text-[13px] leading-5 text-[#2f3941] rounded-md border border-[#e9ebed] bg-[#f8f9f9] px-3 py-2 max-h-72 overflow-y-auto [scrollbar-width:thin]">{brief.text}</pre>}
                {brief.customerSaid.length > 0 && (
                  <div>
                    <p className={LABEL}>The customer&apos;s messages</p>
                    <ul className="space-y-1 max-h-60 overflow-y-auto [scrollbar-width:thin]">
                      {brief.customerSaid.map((m, i) => <li key={i} className="rounded-md border border-[#e9ebed] bg-[#f8f9f9] px-3 py-1.5 whitespace-pre-wrap break-words">{m}</li>)}
                    </ul>
                  </div>
                )}
                {brief.files.length > 0 && (
                  <div>
                    <p className={LABEL}>The customer&apos;s files ({brief.files.length})</p>
                    <ul className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {brief.files.map((f, i) => (
                        <li key={i}>
                          <a href={f.url} target="_blank" rel="noopener noreferrer" title={f.name}
                            className="block rounded-md border border-[#d8dcde] bg-white p-1.5 hover:border-[#87929d] outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40">
                            {/^image\//.test(f.mime)
                              // eslint-disable-next-line @next/next/no-img-element
                              ? <img src={f.url} alt="" className="h-24 w-full object-contain rounded" />
                              : <span className="h-24 flex items-center justify-center rounded bg-[#f8f9f9] text-[12px] font-semibold text-[#49545c]">{(f.name.split('.').pop() || 'file').toUpperCase()}</span>}
                            <span className="mt-1 block truncate text-[12px] text-[#49545c]">{f.name}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            )}
          </div>

          {/* The conversation */}
          <section className={`${CARD} flex flex-col min-h-[360px] max-h-[calc(100vh-150px)] lg:sticky lg:top-0`} aria-label="Messages">
            <h2 className={`${SECTION_HEAD} px-4 py-2.5 border-b border-[#e9ebed]`}>Messages</h2>
            <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-2.5 [scrollbar-width:thin]">
              {messages.length === 0 && <p className="text-[12px] text-[#68737d]">No messages yet. Ask a question or share a file link here. Everyone on the job sees it.</p>}
              {messages.map((m) => {
                const own = m.author.toLowerCase() === myEmail
                return (
                  <div key={m.id} className={`flex flex-col ${own ? 'items-end' : 'items-start'}`}>
                    <p className={`max-w-[88%] whitespace-pre-wrap break-words rounded-lg border px-3 py-2 text-[13px] ${own ? 'border-[#cfe4f5] bg-[#edf7ff]' : 'border-[#e9ebed] bg-[#f8f9f9]'}`}>{m.body}</p>
                    <span className="mt-0.5 text-[11px] text-[#87929d]" title={formatDateTime(m.at)}>{own ? 'You' : memberName(members, m.author)} · {timeAgo(m.at)}</span>
                  </div>
                )
              })}
              <div ref={bottom} />
            </div>
            <form onSubmit={send} className="shrink-0 flex items-end gap-2 border-t border-[#e9ebed] p-3">
              <textarea aria-label="Message" rows={2} className={TEXTAREA} value={text} maxLength={4000} placeholder="Write a message"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(e) } }} />
              <button type="submit" className={BTN_PRIMARY} disabled={sending || !text.trim()}><Send size={14} aria-hidden />Send</button>
            </form>
          </section>
        </div>
      </div>
    </main>
  )
}

// ── The estimate ─────────────────────────────────────────────────────────────
// Style and size, board, printing, finishing, add-ons, and a price per
// quantity with its cost, so the margin is visible.
function EstimateForm({ est, setEst }: { est: Estimate; setEst: (p: Partial<Estimate>) => void }) {
  const text = (k: keyof Omit<Estimate, 'tiers'>, label: string, hint = '', className = '') => (
    <F label={label} className={className}><input className={INPUT} value={String(est[k] ?? '')} placeholder={hint} onChange={(e) => setEst({ [k]: e.target.value } as Partial<Estimate>)} /></F>
  )
  const setTier = (i: number, p: Partial<EstimateTier>) => setEst({ tiers: est.tiers.map((x, n) => (n === i ? { ...x, ...p } : x)) })
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {text('style', 'Box style', 'Tuck end auto bottom', 'col-span-2')}
        <div className="col-span-2">
          <span className={LABEL}>Size (L × W × H)</span>
          <div className="flex gap-1.5">
            {(['length', 'width', 'height'] as const).map((k) => (
              <input key={k} aria-label={k[0].toUpperCase() + k.slice(1)} className={INPUT} value={est[k]} placeholder={k[0].toUpperCase()} onChange={(e) => setEst({ [k]: e.target.value } as Partial<Estimate>)} />
            ))}
            <select aria-label="Unit" className="h-9 px-1.5 rounded-md bg-white border border-[#d8dcde] text-[13px] outline-none focus:border-[#1f73b7]" value={est.unit} onChange={(e) => setEst({ unit: e.target.value })}>
              {['in', 'cm', 'mm'].map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </div>
        </div>
        {text('material', 'Material / board', 'SBS, kraft, corrugated E-flute, rigid', 'col-span-2')}
        {text('thickness', 'Thickness', '18pt')}
        {text('sides', 'Sides printed', 'Outside only')}
        {text('printing', 'Printing', 'CMYK / 2 PMS colors', 'col-span-2')}
        {text('finishing', 'Finishing', 'Matte lamination, spot UV, foil', 'col-span-2')}
        {text('addOns', 'Add-ons', 'Window, insert, handle', 'col-span-2')}
        {text('shipping', 'Shipping cost', 'Included / $')}
        {text('shippingWeight', 'Shipping weight', 'kg / lb')}
        {text('turnaround', 'Turnaround', '12-15 days')}
        {text('vendor', 'Vendor', '', 'col-span-2')}
      </div>
      <div className="overflow-x-auto rounded-md border border-[#e9ebed]">
        <table className="w-full min-w-[580px] text-[13px]">
          <thead>
            <tr className="bg-[#f8f9f9] text-left text-[11px] uppercase tracking-wide text-[#68737d]">
              <th className="px-2 py-2 font-semibold">Quantity</th><th className="px-2 py-2 font-semibold">Unit cost</th><th className="px-2 py-2 font-semibold">Unit price</th>
              <th className="px-2 py-2 font-semibold text-right">Total cost</th><th className="px-2 py-2 font-semibold text-right">Total price</th><th className="px-2 py-2 font-semibold text-right">Margin</th><th className="w-9"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            {est.tiers.map((t, i) => {
              const m = tierMath(t)
              return (
                <tr key={i} className="border-t border-[#e9ebed]">
                  <td className="px-2 py-1.5"><input aria-label="Quantity" className={INPUT} value={t.quantity} placeholder="500" onChange={(e) => setTier(i, { quantity: e.target.value })} /></td>
                  <td className="px-2 py-1.5"><input aria-label="Unit cost" className={INPUT} value={t.unitCost} placeholder="0.60" onChange={(e) => setTier(i, { unitCost: e.target.value })} /></td>
                  <td className="px-2 py-1.5"><input aria-label="Unit price" className={INPUT} value={t.unitPrice} placeholder="0.92" onChange={(e) => setTier(i, { unitPrice: e.target.value })} /></td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-[#49545c]">{usd(m.cost)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums font-semibold">{usd(m.price)}</td>
                  <td className={`px-2 py-1.5 text-right tabular-nums font-semibold ${m.margin === null ? 'text-[#87929d]' : m.margin < 20 ? 'text-[#cc3340]' : 'text-[#038153]'}`}>{m.margin === null ? 'n/a' : `${m.margin}%`}</td>
                  <td className="px-1 py-1.5">{est.tiers.length > 1 && <button type="button" className={ICON_BTN} aria-label={`Remove quantity row ${i + 1}`} title="Remove this row" onClick={() => setEst({ tiers: est.tiers.filter((_, n) => n !== i) })}><Trash2 size={14} aria-hidden /></button>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <button type="button" className={BTN_PLAIN} disabled={est.tiers.length >= 10} onClick={() => setEst({ tiers: [...est.tiers, { quantity: '', unitCost: '', unitPrice: '' }] })}><Plus size={14} aria-hidden />Add quantity</button>
        {text('productionCost', 'Production cost', '$', 'w-[200px]')}
      </div>
    </>
  )
}

// ── The production form ──────────────────────────────────────────────────────
// The sheet the production side works from: invoice and job numbers, who took
// the order, rush or standard, the dates, a product table, the designer's
// detail, the client and where it ships, and the shipping record. On a new
// production job the server fills it from the lead's newest invoice; it is
// stored once somebody saves the job.
const ITEM_COLS: { key: keyof ProductionItem; label: string; hint: string }[] = [
  { key: 'product', label: 'Product', hint: 'Punch insert' },
  { key: 'stock', label: 'Stock', hint: '310gsm cream natural' },
  { key: 'size', label: 'Finish size (L × W × D) in.', hint: '5 x 4.5 x 1' },
  { key: 'lamination', label: 'Lamination', hint: 'Gloss' },
  { key: 'printing', label: 'Printing', hint: 'CMYK / NA' },
  { key: 'quantity', label: 'Quantity', hint: '250' },
]

function ProductionEditor({ form, fromDraft, contactsHidden, hasLead, onChange, onPrint }: {
  form: ProductionForm; fromDraft: boolean; contactsHidden: boolean; hasLead: boolean
  onChange: (f: ProductionForm) => void; onPrint: () => void
}) {
  const set = (p: Partial<ProductionForm>) => onChange({ ...form, ...p })
  const field = (k: 'invoiceNo' | 'jobNo' | 'orderDate' | 'csr' | 'printerDeadline' | 'deliveryDate' | 'folderPath' | 'addOn' | 'handoverToDesigner' | 'sentToProduction', label: string, type = 'text', hint = '', className = '') => (
    <F label={label} className={className}><input type={type} className={INPUT} value={form[k]} placeholder={hint} onChange={(e) => set({ [k]: e.target.value } as Partial<ProductionForm>)} /></F>
  )
  const setItem = (i: number, p: Partial<ProductionItem>) => set({ items: form.items.map((x, n) => (n === i ? { ...x, ...p } : x)) })
  const SUB = 'mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#49545c]'

  return (
    <section className={`${CARD} px-4 py-3 space-y-4`} aria-label="Production form">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className={SECTION_HEAD}>Production form</h2>
        {fromDraft && <Chip tone="amber">Not saved yet</Chip>}
        <button type="button" onClick={onPrint} className={`${BTN_PLAIN} ml-auto`}><Printer size={14} aria-hidden />Print or save as PDF</button>
      </div>
      {fromDraft && (
        <p className="text-[12px] text-[#68737d]">
          {form.invoiceNo
            ? 'Filled from the newest invoice on the lead. Check it, then press Save changes.'
            : hasLead
              ? 'The lead has no invoice yet, so the form starts empty. Fill it in, then press Save changes.'
              : 'This job is not tied to a lead, so the form starts empty. Fill it in, then press Save changes.'}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {field('invoiceNo', 'Invoice no.', 'text', 'IH-029')}
        {field('jobNo', 'Job no.', 'text', 'IH-SK-10282026')}
        {field('orderDate', 'Order date', 'date')}
        {field('csr', 'CSR name')}
        <F label="Order type">
          <select className={`${INPUT} ${form.orderType === 'Rush' ? 'font-semibold text-[#cc3340]' : ''}`} value={form.orderType} onChange={(e) => set({ orderType: e.target.value })}>
            {ORDER_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </F>
        {field('printerDeadline', "Printer's deadline", 'date')}
        {field('deliveryDate', 'Delivery date', 'date')}
        {field('folderPath', 'Folder path')}
      </div>

      <div className="overflow-x-auto rounded-md border border-[#e9ebed]">
        <table className="w-full min-w-[740px] text-[13px]">
          <thead>
            <tr className="bg-[#f8f9f9] text-left text-[11px] uppercase tracking-wide text-[#68737d]">
              {ITEM_COLS.map((c) => <th key={c.key} className="px-2 py-2 font-semibold">{c.label}</th>)}<th className="w-9"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            {form.items.map((it, i) => (
              <tr key={i} className="border-t border-[#e9ebed]">
                {ITEM_COLS.map((c) => (
                  <td key={c.key} className={`px-2 py-1.5 ${c.key === 'quantity' ? 'w-24' : ''}`}>
                    <input aria-label={`${c.label}, line ${i + 1}`} className={INPUT} value={it[c.key]} placeholder={c.hint} onChange={(e) => setItem(i, { [c.key]: e.target.value } as Partial<ProductionItem>)} />
                  </td>
                ))}
                <td className="px-1 py-1.5">{form.items.length > 1 && <button type="button" className={ICON_BTN} aria-label={`Remove product line ${i + 1}`} title="Remove this line" onClick={() => set({ items: form.items.filter((_, n) => n !== i) })}><Trash2 size={14} aria-hidden /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" className={BTN_PLAIN} disabled={form.items.length >= 20} onClick={() => set({ items: [...form.items, blankProductionItem()] })}><Plus size={14} aria-hidden />Add product</button>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {field('addOn', 'Add on', 'text', 'Window, insert, handle, ribbon', 'col-span-2 sm:col-span-4')}
        {field('handoverToDesigner', 'Handover to designer', 'date')}
        {field('sentToProduction', 'Sent to production', 'date')}
      </div>

      <div>
        <p className={SUB}>Designer detail</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {([['die', 'Box die and dimension'], ['color', 'Color'], ['quantity', 'Quantity'], ['stock', 'Stock'], ['addOn', 'Add on']] as const).map(([k, t]) => (
            <F key={k} label={t}><input className={INPUT} value={form.designer[k]} onChange={(e) => set({ designer: { ...form.designer, [k]: e.target.value } })} /></F>
          ))}
        </div>
      </div>

      <div>
        <p className={SUB}>Client</p>
        {contactsHidden ? (
          <p className="text-[12px] text-[#68737d]">Client: {form.client.name || 'not named'}. The phone number and address are kept by the person who took the order and stay on the form.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {([['name', 'Client name'], ['phone', 'Phone no.'], ['company', 'Company']] as const).map(([k, t]) => (
              <F key={k} label={t}><input className={INPUT} value={form.client[k]} onChange={(e) => set({ client: { ...form.client, [k]: e.target.value } })} /></F>
            ))}
            <F label="Ship-to address" className="col-span-2 sm:col-span-3">
              <textarea rows={2} className={TEXTAREA} value={form.client.address} onChange={(e) => set({ client: { ...form.client, address: e.target.value } })} />
            </F>
          </div>
        )}
      </div>

      <div>
        <p className={SUB}>Shipping</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {([['via', 'Ship via', 'text'], ['date', 'Shipping date', 'date'], ['weight', 'Weight', 'text'], ['cartons', 'No. of cartons', 'text'], ['quantity', 'Quantity', 'text'], ['tracking', 'Tracking no(s).', 'text']] as const).map(([k, t, type]) => (
            <F key={k} label={t}><input type={type} className={INPUT} value={form.shipping[k]} onChange={(e) => set({ shipping: { ...form.shipping, [k]: e.target.value } })} /></F>
          ))}
        </div>
        <p className="mt-1 text-[12px] text-[#68737d]">A tracking number saved here is also added to the sale recorded for this lead, if there is one.</p>
        <F label="Shipper review" className="mt-3">
          <textarea rows={2} className={TEXTAREA} value={form.shipperReview} onChange={(e) => set({ shipperReview: e.target.value })} />
        </F>
      </div>
    </section>
  )
}

// ── The printed sheet ────────────────────────────────────────────────────────
// Kept out of sight on screen and the only thing on the page in print. It is
// mounted on <body>, outside the app's frame, because that frame is one screen
// tall and clips what is inside it. Black on white, with the signature boxes
// left empty for a pen.
const PRINT_CSS = '.zd-print-root{display:none}@media print{body>*:not(.zd-print-root){display:none!important}.zd-print-root{display:block!important}html,body{height:auto!important;overflow:visible!important;background:#fff!important}}'

/** "2026-10-28" becomes "10/28/2026", as the sheet writes dates. */
const us = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${m[2]}/${m[3]}/${m[1]}` : '' }

const cellCss: React.CSSProperties = { border: '1px solid #000', padding: '5px 7px', fontSize: 12, verticalAlign: 'top', color: '#000' }
const headCss: React.CSSProperties = { ...cellCss, fontWeight: 700, background: '#e9ebed' }
const bandCss: React.CSSProperties = { ...cellCss, fontWeight: 700, textAlign: 'center', background: '#d8dcde', fontSize: 13 }

function ProductionSheet({ form, siteId, siteName }: { form: ProductionForm; siteId: string; siteName: string }) {
  const [logoFailed, setLogoFailed] = useState(false)
  const rows = Math.max(form.items.length, 3)
  return (
    <div style={{ color: '#000', background: '#fff', fontFamily: 'Arial, Helvetica, sans-serif' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
        <colgroup><col style={{ width: '18%' }} /><col style={{ width: '20%' }} /><col style={{ width: '16%' }} /><col style={{ width: '16%' }} /><col style={{ width: '14%' }} /><col style={{ width: '16%' }} /></colgroup>
        <tbody>
          <tr>
            <td colSpan={3} rowSpan={2} style={{ ...cellCss, textAlign: 'center', verticalAlign: 'middle' }}>
              {siteId && !logoFailed
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={`/api/logo/${encodeURIComponent(siteId)}`} alt={siteName} style={{ maxHeight: 56, maxWidth: '100%', display: 'inline-block' }} onError={() => setLogoFailed(true)} />
                : <b>{siteName}</b>}
            </td>
            <td style={headCss}>Invoice No.</td><td colSpan={2} style={cellCss}>{form.invoiceNo}</td>
          </tr>
          <tr><td style={headCss}>Job No.</td><td colSpan={2} style={cellCss}>{form.jobNo}</td></tr>
          <tr>
            <td colSpan={3} style={{ ...bandCss, fontSize: 16 }}>PRODUCTION FORM</td>
            <td style={headCss}>Order Date</td><td colSpan={2} style={cellCss}>{us(form.orderDate)}</td>
          </tr>
          <tr>
            <td style={headCss}>CSR Name</td><td colSpan={2} style={cellCss}>{form.csr}</td>
            <td style={headCss}>Order Type</td>
            <td colSpan={2} style={{ ...cellCss, fontWeight: 700 }}>{form.orderType === 'Rush' ? 'RUSH' : form.orderType}</td>
          </tr>
          <tr>
            <td style={headCss}>Printer&apos;s Deadline</td><td colSpan={2} style={cellCss}>{us(form.printerDeadline)}</td>
            <td style={headCss}>Delivery Date</td><td colSpan={2} style={cellCss}>{us(form.deliveryDate)}</td>
          </tr>
          <tr>{['Product', 'Stock', 'Finish Size (LWD) in.', 'Lamination', 'Printing', 'Quantity'].map((h) => <td key={h} style={headCss}>{h}</td>)}</tr>
          {Array.from({ length: rows }, (_, i) => form.items[i] ?? blankProductionItem()).map((it, i) => (
            <tr key={i} style={{ height: 26 }}>
              <td style={cellCss}>{it.product}</td><td style={cellCss}>{it.stock}</td><td style={cellCss}>{it.size}</td>
              <td style={cellCss}>{it.lamination}</td><td style={cellCss}>{it.printing}</td><td style={cellCss}>{it.quantity}</td>
            </tr>
          ))}
          <tr><td style={headCss}>Add On</td><td colSpan={5} style={cellCss}>{form.addOn}</td></tr>
          <tr>
            <td colSpan={2} style={headCss}>Handover to Designer:</td><td style={cellCss}>{us(form.handoverToDesigner)}</td>
            <td colSpan={2} style={headCss}>Sent to Production:</td><td style={cellCss}>{us(form.sentToProduction)}</td>
          </tr>
          <tr style={{ height: 34 }}>
            <td colSpan={2} style={headCss}>Output Head Signature:</td><td style={cellCss} />
            <td style={headCss}>CSR Signature:</td><td colSpan={2} style={cellCss} />
          </tr>
          <tr><td colSpan={6} style={bandCss}>DESIGNER DETAIL</td></tr>
          <tr>{['Box Die & Dimension', 'Color', 'Quantity', 'Stock', 'Add On', 'Signature'].map((h) => <td key={h} style={headCss}>{h}</td>)}</tr>
          <tr style={{ height: 30 }}>
            <td style={cellCss}>{form.designer.die}</td><td style={cellCss}>{form.designer.color}</td><td style={cellCss}>{form.designer.quantity}</td>
            <td style={cellCss}>{form.designer.stock}</td><td style={cellCss}>{form.designer.addOn}</td><td style={cellCss} />
          </tr>
          <tr><td colSpan={6} style={bandCss}>CLIENT INFORMATION</td></tr>
          <tr><td style={headCss}>Client Name</td><td colSpan={5} style={cellCss}>{form.client.name}</td></tr>
          <tr>
            <td style={headCss}>Phone No</td><td colSpan={2} style={cellCss}>{form.client.phone}</td>
            <td style={headCss}>Company</td><td colSpan={2} style={cellCss}>{form.client.company}</td>
          </tr>
          <tr><td style={headCss}>Address</td><td colSpan={5} style={{ ...cellCss, whiteSpace: 'pre-line' }}>{form.client.address}</td></tr>
          <tr><td style={headCss}>Folder Path:</td><td colSpan={5} style={cellCss}>{form.folderPath}</td></tr>
          <tr>{['Ship Via', 'Shipping Date', 'Weight', 'No. of Cartons', 'Quantity', 'Tracking No(s).'].map((h) => <td key={h} style={headCss}>{h}</td>)}</tr>
          <tr style={{ height: 30 }}>
            <td style={cellCss}>{form.shipping.via}</td><td style={cellCss}>{us(form.shipping.date)}</td><td style={cellCss}>{form.shipping.weight}</td>
            <td style={cellCss}>{form.shipping.cartons}</td><td style={cellCss}>{form.shipping.quantity}</td><td style={{ ...cellCss, wordBreak: 'break-all' }}>{form.shipping.tracking}</td>
          </tr>
          <tr style={{ height: 40 }}>
            <td style={headCss}>Shipper Review</td><td colSpan={4} style={{ ...cellCss, whiteSpace: 'pre-line' }}>{form.shipperReview}</td>
            <td style={{ ...cellCss, fontWeight: 700 }}>Signature</td>
          </tr>
          <tr><td colSpan={6} style={{ ...cellCss, fontStyle: 'italic', fontSize: 11 }}>If approvals were required and the shipping department shipped without verifying, then the shipping department is responsible.</td></tr>
        </tbody>
      </table>
    </div>
  )
}
