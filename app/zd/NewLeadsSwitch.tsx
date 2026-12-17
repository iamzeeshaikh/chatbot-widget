'use client'

// ZeeDesk: "Off for new leads" on the Team screen's People tab
// (lib/agentoff.ts). Admins only; the server lists this team's assistant
// agents and refuses everyone else, in which case nothing renders.

import { useState } from 'react'
import { UserX } from 'lucide-react'
import { useAgentOff, type AgentOffView, type MovePreview } from '@/lib/agentoffclient'
import { Chip, Notice, BTN_PLAIN, BTN_PRIMARY, CARD, INPUT } from './ui'

export default function NewLeadsSwitch({ enabled, nameOf }: { enabled: boolean; nameOf: (email: string) => string }) {
  const { agents, error, busy, setOff, move } = useAgentOff(enabled)
  if (!enabled || !agents || agents.length === 0) return null
  return (
    <section className={`${CARD} mt-5 px-5 py-4`} aria-labelledby="zd-newleads-head">
      <div className="flex items-start gap-2.5 mb-3">
        <span className="mt-0.5 text-[#68737d]" aria-hidden><UserX size={16} /></span>
        <div className="min-w-0">
          <h2 id="zd-newleads-head" className="text-[15px] font-semibold text-[#2f3941]">New leads from the assistant</h2>
          <p className="text-[12px] text-[#68737d] max-w-3xl">
            Switch a person off while they are away: the assistant gives them no new leads until the time you set, or until switched back.
            Leads they already have stay theirs unless you move them.
          </p>
        </div>
      </div>
      {error && <div className="mb-2"><Notice text={error} bad /></div>}
      <ul className="divide-y divide-[#e9ebed]">
        {agents.map((a) => <Row key={a.email} a={a} busy={busy === a.email} nameOf={nameOf} setOff={setOff} move={move} />)}
      </ul>
    </section>
  )
}

function Row({ a, busy, nameOf, setOff, move }: {
  a: AgentOffView; busy: boolean; nameOf: (email: string) => string
  setOff: (email: string, off: boolean, until?: { date: string; time: string }) => Promise<boolean>
  move: (email: string, dry: boolean) => Promise<MovePreview | null>
}) {
  const name = nameOf(a.email)
  const [form, setForm] = useState(false)
  const [mode, setMode] = useState<'open' | 'until'>('open')
  const [date, setDate] = useState('')
  const [time, setTime] = useState('06:00')
  const [preview, setPreview] = useState<MovePreview | null>(null)
  const [done, setDone] = useState('')

  async function switchOff() {
    if (await setOff(a.email, true, mode === 'until' ? { date, time } : undefined)) { setForm(false); setDone('') }
  }
  async function runMove(dry: boolean) {
    const r = await move(a.email, dry)
    if (!r) return
    if (dry) { setPreview(r); setDone(''); return }
    setPreview(null)
    const n = r.moved.length
    setDone(`${n} lead${n === 1 ? '' : 's'} moved${r.errors.length ? `, ${r.errors.length} failed: ${r.errors.slice(0, 3).join('; ')}` : ''}.`
      + (r.remaining > 0 ? ` ${r.remaining} still to move, in batches of up to 300: press Move their open leads again.` : ''))
  }

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-[#2f3941] truncate">{name}</p>
          <p className="text-[12px] text-[#68737d] truncate">{a.email}</p>
        </div>
        <Chip tone={a.offNow ? 'amber' : 'green'}>{a.label}</Chip>
        {a.offNow ? (
          <>
            <button type="button" className={BTN_PLAIN} disabled={busy} onClick={() => void setOff(a.email, false)}>Take new leads again</button>
            <button type="button" className={BTN_PLAIN} disabled={busy} onClick={() => void runMove(true)}>{busy && !preview ? 'Checking…' : 'Move their open leads…'}</button>
          </>
        ) : !form && (
          <button type="button" className={BTN_PLAIN} disabled={busy} onClick={() => setForm(true)}>Switch off for new leads</button>
        )}
      </div>

      {form && !a.offNow && (
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[13px] text-[#2f3941]" role="group" aria-label={`Switch ${name} off for new leads`}>
          <label className="flex items-center gap-1.5 cursor-pointer"><input type="radio" checked={mode === 'open'} onChange={() => setMode('open')} />Until switched back</label>
          <label className="flex items-center gap-1.5 cursor-pointer"><input type="radio" checked={mode === 'until'} onChange={() => setMode('until')} />Until</label>
          <input type="date" className={`${INPUT} w-[150px]`} value={date} aria-label="End date (Pakistan time)" onChange={(e) => { setDate(e.target.value); setMode('until') }} />
          <input type="time" className={`${INPUT} w-[110px]`} value={time} aria-label="End time (Pakistan time)" onChange={(e) => { setTime(e.target.value); setMode('until') }} />
          <span className="text-[12px] text-[#68737d]">Pakistan time</span>
          <button type="button" className={BTN_PRIMARY} disabled={busy || (mode === 'until' && !date)} onClick={() => void switchOff()}>{busy ? 'Saving…' : 'Switch off'}</button>
          <button type="button" className={BTN_PLAIN} onClick={() => setForm(false)}>Cancel</button>
        </div>
      )}

      {preview && (
        <div className="mt-2 rounded-md border border-[#d8dcde] bg-[#f8f9f9] px-3 py-2 text-[13px] text-[#2f3941]">
          {preview.moved.length === 0 ? (
            <p>{preview.open === 0 ? `${name} has no open leads to move.` : `None of ${name}'s ${preview.open} open leads can move: ${preview.skipped[0]?.why ?? 'nobody is taking new leads'}.`}</p>
          ) : (
            <>
              <p>
                {preview.moved.length} open lead{preview.moved.length === 1 ? '' : 's'} will move:{' '}
                {Object.entries(preview.perMember).map(([e, n]) => `${nameOf(e)} ${n}`).join(', ')}.
                {preview.skipped.length > 0 && ` ${preview.skipped.length} stay with ${name} (${preview.skipped[0].why}).`}
              </p>
              <p className="text-[12px] text-[#68737d] mt-0.5">Each lead shows the new owner and a note on its record. Tasks and the customer are not touched.{preview.moved.length > 300 ? ' Moves up to 300 per press.' : ''}</p>
            </>
          )}
          <div className="mt-2 flex gap-2">
            {preview.moved.length > 0 && (
              <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => void runMove(false)}>{busy ? 'Moving…' : `Move ${Math.min(preview.moved.length, 300)}`}</button>
            )}
            <button type="button" className={BTN_PLAIN} onClick={() => setPreview(null)}>Cancel</button>
          </div>
        </div>
      )}
      {done && <p className="mt-2 text-[12px] text-[#038153]" role="status">{done}</p>}
    </li>
  )
}
