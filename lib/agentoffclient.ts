// Client half of "Off for new leads": the state and calls both front ends use
// (app/members/NewLeadsSwitch.tsx for ZeeOps, app/zd/NewLeadsSwitch.tsx for
// ZeeDesk). Talks only to /api/admin/agent-off; no server imports.

import { useCallback, useEffect, useState } from 'react'

export interface AgentOffView {
  email: string
  off: { until: string | null; by?: string; at?: string; note?: string } | null
  offNow: boolean
  label: string
}
export interface MovePreview {
  person: string
  dry: boolean
  open: number
  moved: { lead: string; ids: string[]; to: string }[]
  skipped: { lead: string; why: string }[]
  perMember: Record<string, number>
  receivers: string[]
  remaining: number
  errors: string[]
}

async function call<T>(init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; error: string; status: number }> {
  try {
    const r = await fetch('/api/admin/agent-off', init)
    const j = await r.json().catch(() => ({}))
    if (!r.ok) return { ok: false, error: String(j?.error || 'That did not work. Try again.'), status: r.status }
    return { ok: true, data: j as T }
  } catch {
    return { ok: false, error: 'Could not reach the server. Try again.', status: 0 }
  }
}
const post = (body: object): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

/**
 * `enabled` false (not an admin, or sports) = never calls. `agents` stays null
 * when the server says the feature is not here (403), so the caller renders nothing.
 */
export function useAgentOff(enabled: boolean) {
  const [agents, setAgents] = useState<AgentOffView[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  const reload = useCallback(async () => {
    const r = await call<{ agents: AgentOffView[] }>()
    if (r.ok) { setAgents(r.data.agents ?? []); setError('') }
    else if (r.status === 403 || r.status === 401) setAgents(null)
    else setError(r.error)
  }, [])

  useEffect(() => {
    if (!enabled) return
    const t = setTimeout(() => { void reload() }, 0)
    return () => clearTimeout(t)
  }, [enabled, reload])

  const setOff = useCallback(async (email: string, off: boolean, until?: { date: string; time: string }) => {
    setBusy(email); setError('')
    const r = await call<{ agents: AgentOffView[] }>(post(off
      ? { email, action: 'off', ...(until?.date ? { untilDate: until.date, untilTime: until.time || '06:00' } : {}) }
      : { email, action: 'on' }))
    setBusy('')
    if (!r.ok) { setError(r.error); return false }
    setAgents(r.data.agents ?? [])
    return true
  }, [])

  const move = useCallback(async (email: string, dry: boolean): Promise<MovePreview | null> => {
    setBusy(email); setError('')
    const r = await call<{ move: MovePreview }>(post({ email, action: 'move', dry }))
    setBusy('')
    if (!r.ok) { setError(r.error); return null }
    return r.data.move
  }, [])

  return { agents, error, busy, reload, setOff, move }
}
