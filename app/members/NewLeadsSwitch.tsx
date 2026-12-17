'use client'

// "Off for new leads" on the packaging Members page (lib/agentoff.ts). Admins
// only; the server decides who is listed (this workspace's bot agents) and
// says 403 for sports, in which case nothing renders.

import { useState } from 'react'
import { useAgentOff, type AgentOffView, type MovePreview } from '@/lib/agentoffclient'

export default function NewLeadsSwitch({ enabled, nameOf }: { enabled: boolean; nameOf: (email: string) => string }) {
  const { agents, error, busy, setOff, move } = useAgentOff(enabled)
  if (!enabled || !agents || agents.length === 0) return null
  return (
    <div className="mt-6 bg-gray-100 rounded-xl border border-gray-200 overflow-hidden">
      <div className="px-4 py-3 border-b border-gray-200">
        <h2 className="text-sm font-semibold text-gray-900">New leads from the quote bot</h2>
        <p className="text-[11px] text-gray-500 mt-0.5">
          Switch an agent off while they are away: the bot deals them no new leads until the time you set, or until switched back.
          Leads they already hold stay theirs unless you move them. Everyone else keeps the usual even daily split.
        </p>
      </div>
      {error && <p className="mx-4 mt-3 text-red-600 text-xs bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
      <ul>
        {agents.map((a) => (
          <AgentRow key={a.email} a={a} name={nameOf(a.email)} busy={busy === a.email} nameOf={nameOf}
            setOff={setOff} move={move} />
        ))}
      </ul>
    </div>
  )
}

function AgentRow({ a, name, busy, nameOf, setOff, move }: {
  a: AgentOffView; name: string; busy: boolean; nameOf: (email: string) => string
  setOff: (email: string, off: boolean, until?: { date: string; time: string }) => Promise<boolean>
  move: (email: string, dry: boolean) => Promise<MovePreview | null>
}) {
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
    <li className="px-4 py-3 border-t border-gray-100 first:border-t-0">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-gray-900 truncate">{name}</p>
          <p className="text-[11px] text-gray-500 truncate">{a.email}</p>
        </div>
        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${a.offNow ? 'bg-amber-100 text-amber-800 border-amber-300' : 'bg-green-100 text-green-700 border-green-300'}`}>
          {a.label}
        </span>
        {a.offNow ? (
          <>
            <button disabled={busy} onClick={() => void setOff(a.email, false)}
              className="text-xs px-2.5 py-1 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-100 disabled:opacity-50">Take new leads again</button>
            <button disabled={busy} onClick={() => void runMove(true)}
              className="text-xs px-2.5 py-1 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-100 disabled:opacity-50">{busy && !preview ? 'Checking…' : 'Move their open leads…'}</button>
          </>
        ) : !form && (
          <button disabled={busy} onClick={() => setForm(true)}
            className="text-xs px-2.5 py-1 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-100 disabled:opacity-50">Switch off for new leads</button>
        )}
      </div>

      {form && !a.offNow && (
        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-gray-700">
          <label className="flex items-center gap-1 cursor-pointer">
            <input type="radio" checked={mode === 'open'} onChange={() => setMode('open')} /> Until switched back
          </label>
          <label className="flex items-center gap-1 cursor-pointer">
            <input type="radio" checked={mode === 'until'} onChange={() => setMode('until')} /> Until
          </label>
          <input type="date" value={date} onChange={(e) => { setDate(e.target.value); setMode('until') }} aria-label="End date (Pakistan time)"
            className="bg-gray-200 border border-gray-300 rounded px-2 py-1 text-xs text-gray-900" />
          <input type="time" value={time} onChange={(e) => { setTime(e.target.value); setMode('until') }} aria-label="End time (Pakistan time)"
            className="bg-gray-200 border border-gray-300 rounded px-2 py-1 text-xs text-gray-900" />
          <span className="text-[11px] text-gray-500">Pakistan time</span>
          <button disabled={busy || (mode === 'until' && !date)} onClick={() => void switchOff()}
            className="text-xs bg-amber-600 hover:bg-amber-700 text-white px-2.5 py-1 rounded disabled:opacity-50">{busy ? '…' : 'Switch off'}</button>
          <button onClick={() => setForm(false)} className="text-xs bg-gray-200 hover:bg-gray-300 text-gray-700 px-2.5 py-1 rounded">Cancel</button>
        </div>
      )}

      {preview && (
        <div className="mt-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-700">
          {preview.moved.length === 0 ? (
            <p>{preview.open === 0 ? `${name} has no open leads to move.` : `None of ${name}'s ${preview.open} open leads can move: ${preview.skipped[0]?.why ?? 'nobody is taking new leads'}.`}</p>
          ) : (
            <>
              <p>
                {preview.moved.length} open lead{preview.moved.length === 1 ? '' : 's'} will move:{' '}
                {Object.entries(preview.perMember).map(([e, n]) => `${nameOf(e)} ${n}`).join(', ')}.
                {preview.skipped.length > 0 && ` ${preview.skipped.length} stay with ${name} (${preview.skipped[0].why}).`}
              </p>
              <p className="text-[11px] text-gray-500 mt-0.5">Each lead shows the new owner and a note on its record. Tasks and the customer are not touched.{preview.moved.length > 300 ? ' Moves up to 300 per press.' : ''}</p>
            </>
          )}
          <div className="mt-2 flex gap-2">
            {preview.moved.length > 0 && (
              <button disabled={busy} onClick={() => void runMove(false)}
                className="text-xs bg-blue-600 hover:bg-blue-700 text-white px-2.5 py-1 rounded disabled:opacity-50">{busy ? 'Moving…' : `Move ${Math.min(preview.moved.length, 300)}`}</button>
            )}
            <button onClick={() => setPreview(null)} className="text-xs bg-gray-200 hover:bg-gray-300 text-gray-700 px-2.5 py-1 rounded">Cancel</button>
          </div>
        </div>
      )}
      {done && <p className="mt-2 text-xs text-green-700">{done}</p>}
    </li>
  )
}
