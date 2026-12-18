import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { hasFeature, workspaceKind } from '@/lib/workspaces'
import {
  MAX_TEMPLATES_EACH, cleanTemplate, isBuiltinId, newTemplateId, templateProblem, templatesFor, type TemplateRow,
} from '@/lib/emailtemplates'
import { loadTemplateRows, writeTemplateRow } from '@/lib/emailtemplatesload'

export const dynamic = 'force-dynamic'

// Email templates for the composer (lib/emailtemplates.ts).
//
// GET    the templates this member can insert: their dashboard's shared ones
//        (the built-in set included) and their own.
// POST   save one. `shared: true` is admin-only; without it the template is
//        the member's own. `id` saves over one they may change.
// DELETE ?id=…  remove their own; an admin removes (or hides a built-in)
//        shared one for their dashboard.
//
// No lead data passes through here: a template is text with placeholders, and
// the composer fills them in the browser from the record it already has.
async function who(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  // Packaging and ZeeDesk only: the sports dashboard was not asked for templates.
  if (!hasFeature(member.workspace, 'email') || workspaceKind(member.workspace) !== 'packaging') return { error: NextResponse.json({ error: 'Email is not enabled for this workspace' }, { status: 403 }) }
  return { member }
}

export async function GET(req: NextRequest) {
  const w = await who(req)
  if (w.error) return w.error
  const rows = await loadTemplateRows()
  // The read failing must not look like "no templates": the built-in set is
  // code, so it is still offered, and the screen is told the saved ones are missing.
  const templates = templatesFor(rows ?? [], w.member)
  return NextResponse.json({ ok: true, templates, canShare: w.member.role === 'admin', ...(rows ? {} : { warning: 'Saved templates could not be loaded just now. The standard ones are shown.' }) })
}

export async function POST(req: NextRequest) {
  const w = await who(req)
  if (w.error) return w.error
  const me = w.member.email.trim().toLowerCase()
  const isAdmin = w.member.role === 'admin'
  const body = await req.json().catch(() => ({}))
  const t = cleanTemplate(body)
  const problem = templateProblem(t)
  if (problem) return NextResponse.json({ error: problem }, { status: 400 })
  const shared = body.shared === true
  if (shared && !isAdmin) return NextResponse.json({ error: 'Only an admin can save a template for everyone. Save it as your own instead.' }, { status: 403 })

  const rows = await loadTemplateRows()
  if (!rows) return NextResponse.json({ error: 'Templates could not be read just now. Try again in a moment.' }, { status: 503 })
  const mineNow = templatesFor(rows, w.member)
  const scope = shared ? 'shared' : 'mine'
  // Saving under a name they already use in that list replaces that template.
  const wanted = typeof body.id === 'string' ? body.id : ''
  const existing = mineNow.find((x) => x.scope === scope && (wanted ? x.id === wanted : x.name.toLowerCase() === t.name.toLowerCase()))
  if (wanted && !existing) return NextResponse.json({ error: 'That template is not one you can change.' }, { status: 404 })
  if (!existing && mineNow.filter((x) => x.scope === scope).length >= MAX_TEMPLATES_EACH) {
    return NextResponse.json({ error: `There are already ${MAX_TEMPLATES_EACH} ${shared ? 'shared templates' : 'templates of your own'}. Delete one first.` }, { status: 400 })
  }
  const row: TemplateRow = {
    id: existing?.id ?? newTemplateId(), workspace: w.member.workspace, scope, ...(shared ? {} : { owner: me }),
    ...t, by: me, at: new Date().toISOString(),
  }
  const error = await writeTemplateRow(row)
  if (error) return NextResponse.json({ error: 'The template could not be saved. Try again.' }, { status: 500 })
  return NextResponse.json({ ok: true, id: row.id, templates: templatesFor([...rows, row], w.member) })
}

export async function DELETE(req: NextRequest) {
  const w = await who(req)
  if (w.error) return w.error
  const me = w.member.email.trim().toLowerCase()
  const id = req.nextUrl.searchParams.get('id') ?? ''
  const rows = await loadTemplateRows()
  if (!rows) return NextResponse.json({ error: 'Templates could not be read just now. Try again in a moment.' }, { status: 503 })
  const target = templatesFor(rows, w.member).find((x) => x.id === id)
  if (!target) return NextResponse.json({ error: 'That template is not in your list.' }, { status: 404 })
  if (target.scope === 'shared' && w.member.role !== 'admin') return NextResponse.json({ error: 'Only an admin can remove a shared template.' }, { status: 403 })
  const row: TemplateRow = {
    id: target.id, workspace: w.member.workspace, scope: target.scope, ...(target.scope === 'mine' ? { owner: me } : {}),
    name: target.name, subject: target.subject, body: target.body, by: me, at: new Date().toISOString(), deleted: true,
  }
  const error = await writeTemplateRow(row)
  if (error) return NextResponse.json({ error: 'The template could not be removed. Try again.' }, { status: 500 })
  return NextResponse.json({ ok: true, wasBuiltin: isBuiltinId(target.id), templates: templatesFor([...rows, row], w.member) })
}
