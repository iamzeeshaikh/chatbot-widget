'use client'

import { useState, useEffect, useCallback } from 'react'
import Signatures from './Signatures'
import NewLeadsSwitch from './NewLeadsSwitch'
import { useRouter } from 'next/navigation'
import { Trophy, Package, Pencil, Trash2 } from 'lucide-react'

interface Member {
  id: string
  email: string
  role: 'admin' | 'standard'
  assigned_sites: string[]
  created_at: string
  /** What a CUSTOMER sees when this member answers in the chat widget. */
  display_name: string
  /** 'set' when somebody chose it; 'derived' when it came from the address. */
  display_name_source: 'set' | 'derived'
  /** The member's own phone — the line the CRM rings when they place a call. */
  call_phone: string
  /** Sees only the leads assigned to them (lib/ownleads.ts). */
  own_leads_only?: boolean
  hide_contacts?: boolean
}
interface Site { site_id: string; name: string; bot_name: string; primary_color: string }

const emptyForm = { email: '', password: '', role: 'standard' as 'admin' | 'standard', sites: [] as string[] }

export default function MembersPage() {
  const router = useRouter()
  const [authChecked, setAuthChecked] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)
  const [workspace, setWorkspace] = useState<'sports' | 'packaging'>('packaging')

  const [members, setMembers] = useState<Member[]>([])
  const [sites, setSites] = useState<Site[]>([])
  // Who may see every lead without being an admin (lib/teamlead.ts).
  const [leads, setLeads] = useState<string[]>([])
  const [leadBusy, setLeadBusy] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Add form
  const [showAdd, setShowAdd] = useState(false)
  const [addForm, setAddForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)

  // Edit
  const [editId, setEditId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState<{ role: 'admin' | 'standard'; sites: string[]; password: string; displayName: string; callPhone: string }>({ role: 'standard', sites: [], password: '', displayName: '', callPhone: '' })

  // Delete
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => { if (!r.ok) throw new Error('unauth'); return r.json() })
      .then((m) => {
        if (m.role !== 'admin') { router.replace('/'); return }
        setWorkspace(m.workspace === 'sports' ? 'sports' : 'packaging')
        setIsAdmin(true)
        setAuthChecked(true)
      })
      .catch(() => { window.location.href = '/login' })
  }, [router])

  const load = useCallback(async () => {
    setLoading(true)
    const [m, s] = await Promise.all([
      fetch('/api/admin/members').then((r) => r.json()).catch(() => ({ members: [] })),
      fetch('/api/admin/sites').then((r) => r.json()).catch(() => ({ sites: [] })),
    ])
    setMembers(m.members ?? [])
    setSites(s.sites ?? [])
    setLoading(false)
  }, [])

  useEffect(() => { if (isAdmin) load() }, [isAdmin, load])

  const siteName = (id: string) => sites.find((s) => s.site_id === id)?.name ?? id

  useEffect(() => {
    let alive = true
    fetch('/api/admin/team-lead')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d?.leads) setLeads(d.leads.map((e: string) => e.toLowerCase())) })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  async function toggleLead(email: string, lead: boolean) {
    setLeadBusy(email); setError('')
    const r = await fetch('/api/admin/team-lead', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lead }),
    })
    const j = await r.json().catch(() => ({}))
    setLeadBusy(null)
    if (!r.ok) { setError(j.error || 'Could not change that.'); return }
    const e = email.toLowerCase()
    setLeads((cur) => (lead ? [...cur, e] : cur.filter((x) => x !== e)))
  }

  // "Own leads only" (lib/ownleads.ts) — packaging only.
  const [ownBusy, setOwnBusy] = useState<string | null>(null)
  async function toggleOwnLeads(id: string, on: boolean) {
    setOwnBusy(id); setError('')
    const r = await fetch('/api/admin/members', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, own_leads_only: on }),
    })
    const j = await r.json().catch(() => ({}))
    setOwnBusy(null)
    if (!r.ok) { setError(j.error || 'Could not change that.'); return }
    setMembers((cur) => cur.map((x) => (x.id === id ? { ...x, own_leads_only: on } : x)))
  }

  // "Hide customer contacts" (lib/pii.ts) — packaging only.
  async function toggleHideContacts(id: string, on: boolean) {
    setOwnBusy(id); setError('')
    const r = await fetch('/api/admin/members', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, hide_contacts: on }),
    })
    const j = await r.json().catch(() => ({}))
    setOwnBusy(null)
    if (!r.ok) { setError(j.error || 'Could not change that.'); return }
    setMembers((cur) => cur.map((x) => (x.id === id ? { ...x, hide_contacts: on } : x)))
  }

  async function addMember(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true); setError('')
    const res = await fetch('/api/admin/members', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: addForm.email.trim(),
        password: addForm.password,
        role: addForm.role,
        assigned_sites: addForm.role === 'admin' ? [] : addForm.sites,
      }),
    })
    const data = await res.json()
    setSaving(false)
    if (!res.ok) { setError(data.error || 'Could not add member'); return }
    setShowAdd(false); setAddForm(emptyForm)
    load()
  }

  function startEdit(m: Member) {
    setEditId(m.id)
    // Only a name somebody CHOSE is seeded — a derived one stays a placeholder,
    // so opening the editor and saving does not silently freeze today's guess
    // into a stored value.
    setEditForm({
      role: m.role, sites: m.assigned_sites ?? [], password: '',
      displayName: m.display_name_source === 'set' ? m.display_name : '',
      callPhone: m.call_phone ?? '',
    })
    setError('')
  }

  async function saveEdit(id: string) {
    setBusyId(id); setError('')
    const res = await fetch('/api/admin/members', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id, role: editForm.role,
        assigned_sites: editForm.role === 'admin' ? [] : editForm.sites,
        password: editForm.password || undefined,
        // Always sent while editing, '' included: an empty box CLEARS the name
        // and falls back to the one derived from the address.
        display_name: editForm.displayName,
        call_phone: editForm.callPhone,
      }),
    })
    const data = await res.json()
    setBusyId(null)
    if (!res.ok) { setError(data.error || 'Could not update member'); return }
    setEditId(null)
    load()
  }

  async function removeMember(id: string) {
    setBusyId(id); setError('')
    const res = await fetch('/api/admin/members', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    const data = await res.json()
    setBusyId(null); setConfirmDeleteId(null)
    if (!res.ok) { setError(data.error || 'Could not remove member'); return }
    load()
  }

  function toggleSite(list: string[], id: string): string[] {
    return list.includes(id) ? list.filter((s) => s !== id) : [...list, id]
  }

  if (!authChecked) {
    return <div className="min-h-screen bg-gray-100 flex items-center justify-center text-gray-500 text-sm">Checking access…</div>
  }

  return (
    <div className="min-h-screen bg-gray-100 text-gray-900">
      {/* Header */}
      <div className="border-b border-gray-200 bg-white/95 backdrop-blur px-5 py-3 flex items-center justify-between sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <button onClick={() => router.push('/')} className="px-2.5 py-1.5 text-xs text-gray-500 hover:text-gray-900 bg-gray-100 hover:bg-gray-200 border border-gray-200 rounded-lg transition-colors">← Dashboard</button>
          <div>
            <h1 className="text-base font-bold text-gray-900 leading-tight flex items-center gap-2">
              {workspace === 'sports'
                ? <><Trophy size={15} strokeWidth={2} aria-hidden /> Sports</>
                : <><Package size={15} strokeWidth={2} aria-hidden /> Packaging</>} Members
            </h1>
            <p className="text-gray-500 text-[11px]">Manage who can access the {workspace} dashboard</p>
          </div>
        </div>
        <button onClick={() => { setShowAdd(true); setAddForm(emptyForm); setError('') }}
          className="px-3.5 py-1.5 text-xs font-medium text-gray-900 rounded-lg transition-colors"
          style={{ backgroundColor: workspace === 'sports' ? '#16a34a' : '#2563eb' }}>
          + Add member
        </button>
      </div>

      <div className="p-6 max-w-5xl mx-auto">
        {error && !showAdd && !editId && (
          <p className="text-red-600 text-xs bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-4">{error}</p>
        )}

        {loading ? (
          <div className="flex items-center gap-3 py-12 text-gray-500">
            <div className="w-4 h-4 border-2 border-gray-300 border-t-gray-300 rounded-full animate-spin" />
            <span className="text-sm">Loading members…</span>
          </div>
        ) : (
          <div className="bg-gray-100 rounded-xl border border-gray-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-100">
                  {['Email', 'Shown to customers', 'Role', 'Assigned Sites', 'Added', ''].map((h) => (
                    <th key={h} className="text-left px-4 py-2.5 text-[11px] text-gray-500 font-semibold uppercase tracking-wide">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {members.length === 0 ? (
                  <tr><td colSpan={6} className="text-center py-12 text-gray-500 text-sm">No members yet</td></tr>
                ) : members.map((m) => {
                  const isEditing = editId === m.id
                  if (isEditing) return (
                    <tr key={m.id} className="border-b border-gray-200 bg-gray-50 align-top">
                      <td className="px-4 py-3 text-gray-900">{m.email}</td>
                      {/* The name on the bubble in the customer's chat window.
                          Left empty it falls back to one derived from the
                          address ("samirkhan@…" → "Samirkhan"), which is why the
                          derived form is the placeholder rather than the value:
                          the box has to be able to look empty. */}
                      <td className="px-4 py-3">
                        <input value={editForm.displayName} onChange={(e) => setEditForm({ ...editForm, displayName: e.target.value })}
                          maxLength={40} placeholder={m.display_name}
                          aria-label="Name shown to customers"
                          className="block w-40 bg-gray-200 border border-gray-300 rounded px-2 py-1 text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-blue-500" />
                        {/* The member's OWN phone. The CRM rings this first when
                            they press Call, then bridges the customer — so it is
                            never shown to a customer, and the customer's number
                            is never shown to them. */}
                        <input value={editForm.callPhone} onChange={(e) => setEditForm({ ...editForm, callPhone: e.target.value })}
                          maxLength={24} placeholder="+92300…  (their phone, for calls)"
                          aria-label="Member's own phone for calls"
                          className="mt-1 block w-48 bg-gray-200 border border-gray-300 rounded px-2 py-1 text-[11px] text-gray-900 placeholder-gray-400 focus:outline-none focus:border-blue-500" />
                      </td>
                      <td className="px-4 py-3">
                        <select value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value as 'admin' | 'standard' })}
                          className="bg-gray-200 border border-gray-300 rounded px-2 py-1 text-xs text-gray-900 focus:outline-none focus:border-blue-500">
                          <option value="admin">Admin</option>
                          <option value="standard">Standard</option>
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        {editForm.role === 'admin' ? (
                          <span className="text-xs text-gray-500">All sites</span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5 max-w-md">
                            <p className="w-full text-[11px] text-gray-500 mb-0.5">
                              {editForm.sites.length === 0
                                ? 'Nothing picked — this member covers every site, including any added later.'
                                : `Only these ${editForm.sites.length} site${editForm.sites.length === 1 ? '' : 's'}. Clear them all to cover every site.`}
                            </p>
                            {sites.map((s) => {
                              const on = editForm.sites.includes(s.site_id)
                              return (
                                <button key={s.site_id} type="button" onClick={() => setEditForm({ ...editForm, sites: toggleSite(editForm.sites, s.site_id) })}
                                  className={`text-[11px] px-2 py-1 rounded-full border transition-colors ${on ? 'bg-blue-600 border-blue-500 text-white' : 'bg-gray-200 border-gray-300 text-gray-500 hover:border-gray-400'}`}>
                                  {s.name}
                                </button>
                              )
                            })}
                          </div>
                        )}
                        <input type="password" value={editForm.password} onChange={(e) => setEditForm({ ...editForm, password: e.target.value })}
                          placeholder="New password (optional)"
                          className="mt-2 block w-56 bg-gray-200 border border-gray-300 rounded px-2 py-1 text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-blue-500" />
                      </td>
                      <td className="px-4 py-3 text-gray-500 text-xs whitespace-nowrap">{new Date(m.created_at).toLocaleDateString()}</td>
                      <td className="px-4 py-3">
                        <div className="flex gap-1">
                          <button onClick={() => saveEdit(m.id)} disabled={busyId === m.id} className="text-xs bg-green-600 hover:bg-green-700 text-white px-2 py-1 rounded disabled:opacity-50">{busyId === m.id ? '…' : 'Save'}</button>
                          <button onClick={() => setEditId(null)} className="text-xs bg-gray-200 hover:bg-gray-300 text-gray-700 px-2 py-1 rounded">Cancel</button>
                        </div>
                      </td>
                    </tr>
                  )

                  return (
                    <tr key={m.id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors group">
                      <td className="px-4 py-3 text-gray-900 font-medium">{m.email}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="text-xs text-gray-800">{m.display_name}</span>
                        {m.display_name_source === 'derived' && (
                          <span title="Taken from the email address. Edit this member to set a proper name."
                            className="ml-1.5 text-[10px] text-gray-500 border border-gray-300 rounded-full px-1.5 py-0.5">auto</span>
                        )}
                        {m.call_phone
                          ? <span className="block text-[10px] text-gray-500 mt-0.5" title="Rung first when this member places a call">☎ {m.call_phone}</span>
                          : <span className="block text-[10px] text-gray-400 mt-0.5" title="Without a number, this member cannot place calls from the CRM">no call number</span>}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${m.role === 'admin' ? 'bg-purple-100 text-purple-700 border border-purple-300' : 'bg-gray-200 text-gray-700 border border-gray-300'}`}>
                          {m.role === 'admin' ? 'Admin' : 'Standard'}
                        </span>
                        {/* Team lead is not a role in the members table — there
                            is no DDL access to add one — so it is shown next to
                            the role rather than instead of it. */}
                        {m.role !== 'admin' && (
                          leads.includes(m.email.toLowerCase()) ? (
                            <button disabled={!isAdmin || leadBusy === m.email}
                              onClick={() => toggleLead(m.email, false)}
                              title={isAdmin ? 'Sees every lead in the workspace. Click to remove.' : 'Sees every lead in the workspace'}
                              className="block mt-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 disabled:opacity-60">
                              Team lead
                            </button>
                          ) : isAdmin ? (
                            <button disabled={leadBusy === m.email}
                              onClick={() => toggleLead(m.email, true)}
                              title="Let this member see every lead in the workspace, without admin powers"
                              className="block mt-1 text-[10px] text-gray-500 hover:text-amber-800 underline decoration-dotted disabled:opacity-60">
                              make team lead
                            </button>
                          ) : null
                        )}
                        {m.role !== 'admin' && workspace === 'packaging' && isAdmin && (
                          <label className="flex items-center gap-1 mt-1 text-[10px] text-gray-600 cursor-pointer"
                            title="Sees only the leads assigned to him or her — no unassigned leads, nobody else's leads, prices or design requests">
                            <input type="checkbox" className="h-3 w-3" checked={!!m.own_leads_only} disabled={ownBusy === m.id}
                              onChange={(e) => toggleOwnLeads(m.id, e.target.checked)} />
                            Own leads only
                          </label>
                        )}
                        {m.role !== 'admin' && workspace === 'packaging' && isAdmin && (
                          <label className="flex items-center gap-1 mt-1 text-[10px] text-gray-600 cursor-pointer"
                            title="Works leads (email, WhatsApp, calls through ZeeOps) without ever seeing a customer's email address or phone number">
                            <input type="checkbox" className="h-3 w-3" checked={!!m.hide_contacts} disabled={ownBusy === m.id}
                              onChange={(e) => toggleHideContacts(m.id, e.target.checked)} />
                            Hide customer contacts
                          </label>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {m.role === 'admin' ? (
                          <span className="text-xs text-gray-500">All sites</span>
                        ) : m.assigned_sites.length === 0 ? (
                          /* An empty list means EVERY site in the workspace, not
                             none — including any site added later. It read
                             "None assigned", which described the stored value
                             and the opposite of what the member actually sees. */
                          <span className="text-xs text-gray-500"
                            title="No sites were picked, so this member covers every site in the workspace — including any added later. Pick sites to narrow them.">
                            All sites <span className="text-gray-400">(nothing picked)</span>
                          </span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {m.assigned_sites.map((id) => (
                              <span key={id} className="text-[11px] px-2 py-0.5 rounded-full bg-gray-200 border border-gray-300 text-gray-700">{siteName(id)}</span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-gray-500 text-xs whitespace-nowrap">{new Date(m.created_at).toLocaleDateString()}</td>
                      <td className="px-4 py-3">
                        {confirmDeleteId === m.id ? (
                          <div className="flex items-center gap-1">
                            <span className="text-xs text-gray-700">Remove?</span>
                            <button onClick={() => removeMember(m.id)} disabled={busyId === m.id} className="text-xs text-red-600 hover:text-red-700 font-semibold">Yes</button>
                            <span className="text-xs text-gray-500">·</span>
                            <button onClick={() => setConfirmDeleteId(null)} className="text-xs text-gray-500 hover:text-gray-600">No</button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button onClick={() => startEdit(m)} className="p-1.5 text-gray-500 hover:text-blue-700 hover:bg-gray-200 rounded-lg" title="Edit"><Pencil size={13} strokeWidth={2} aria-hidden /></button>
                            <button onClick={() => setConfirmDeleteId(m.id)} className="p-1.5 text-gray-500 hover:text-red-600 hover:bg-gray-200 rounded-lg" title="Remove"><Trash2 size={13} strokeWidth={2} aria-hidden /></button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Who the quote bot deals new leads to (lib/agentoff.ts). Packaging
            admins only; the route refuses sports too. */}
        {!loading && (
          <NewLeadsSwitch enabled={isAdmin && workspace === 'packaging'}
            nameOf={(e) => members.find((m) => m.email.toLowerCase() === e.toLowerCase())?.display_name || e} />
        )}

        {/* Signatures live here rather than on their own page: this is already
            the screen for "who is on the team and what can they do", and a job
            title belongs next to the person it names. */}
        {!loading && (
          <Signatures isAdmin={isAdmin} siteNames={Object.fromEntries(sites.map((x) => [x.site_id, x.name]))} />
        )}
      </div>

      {/* Add member modal */}
      {showAdd && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-20" onClick={() => setShowAdd(false)}>
          <div className="bg-gray-100 border border-gray-200 rounded-2xl p-6 w-full max-w-md shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-bold text-gray-900 mb-4">Add member</h2>
            <form onSubmit={addMember} className="space-y-4">
              <div>
                <label className="block text-xs text-gray-500 font-medium mb-1">Email</label>
                <input type="email" required value={addForm.email} onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                  className="w-full bg-gray-200 border border-gray-300 rounded-lg px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-blue-500" placeholder="member@example.com" />
              </div>
              <div>
                <label className="block text-xs text-gray-500 font-medium mb-1">Password</label>
                <input type="text" required minLength={6} value={addForm.password} onChange={(e) => setAddForm({ ...addForm, password: e.target.value })}
                  className="w-full bg-gray-200 border border-gray-300 rounded-lg px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-blue-500" placeholder="At least 6 characters" />
              </div>
              <div>
                <label className="block text-xs text-gray-500 font-medium mb-1">Role</label>
                <select value={addForm.role} onChange={(e) => setAddForm({ ...addForm, role: e.target.value as 'admin' | 'standard' })}
                  className="w-full bg-gray-200 border border-gray-300 rounded-lg px-3 py-2.5 text-sm text-gray-900 focus:outline-none focus:border-blue-500">
                  <option value="standard">Standard — assigned sites only</option>
                  <option value="admin">Admin — full access, all sites</option>
                </select>
              </div>
              {addForm.role === 'standard' && (
                <div>
                  <label className="block text-xs text-gray-500 font-medium mb-1.5">Assigned sites</label>
                  <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                    {sites.map((s) => {
                      const on = addForm.sites.includes(s.site_id)
                      return (
                        <button key={s.site_id} type="button" onClick={() => setAddForm({ ...addForm, sites: toggleSite(addForm.sites, s.site_id) })}
                          className={`text-xs px-2.5 py-1.5 rounded-full border transition-colors ${on ? 'bg-blue-600 border-blue-500 text-white' : 'bg-gray-200 border-gray-300 text-gray-500 hover:border-gray-400'}`}>
                          {s.name}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
              {error && <p className="text-red-600 text-xs bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
              <div className="flex gap-2 pt-1">
                <button type="submit" disabled={saving} className="flex-1 bg-blue-600 hover:bg-blue-700 text-white font-medium py-2.5 rounded-lg text-sm disabled:opacity-50">{saving ? 'Adding…' : 'Add member'}</button>
                <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2.5 bg-gray-200 hover:bg-gray-200 text-gray-700 rounded-lg text-sm">Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
