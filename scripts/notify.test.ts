// npm run test:notify: the bell's notification panel (lib/notifycore.ts).
export {}
const n = await import('../lib/notifycore.ts')
const { CRM_ROLES } = await import('../lib/crm.ts')
const { isControlRole } = await import('../lib/controlroles.ts')
const { jobsOnlyMayCall } = await import('../lib/jobsonly.ts')
const { ownLeadsMayCall } = await import('../lib/ownleads.ts')
let fail = 0
const eq = (got: unknown, want: unknown, m: string) => { if (JSON.stringify(got) !== JSON.stringify(want)) { fail++; console.log('FAIL', m, 'got', JSON.stringify(got), 'want', JSON.stringify(want)) } }

// Both roles are control roles: never a chat message, a preview or a message count.
for (const r of [n.CRM_NOTIFY_ROLE, n.CRM_NOTIFY_READ_ROLE]) {
  eq((CRM_ROLES as readonly string[]).includes(r), true, `${r} is in CRM_ROLES`)
  eq(isControlRole(r), true, `${r} is a control role`)
}
// One session per member and workspace, whatever the case of the address.
eq(n.notifySession('packaging', ' Ali@Example.com '), 'zeeops-notify-packaging-ali@example.com', 'session key')
eq(n.notifySession('packaging', 'a@x.com') === n.notifySession('packaging', 'b@x.com'), false, 'two members never share a session')
// A designer's account and an own-leads-only member may read their own alerts.
eq(jobsOnlyMayCall('/api/notifications'), true, 'designer may call the bell')
eq(ownLeadsMayCall('/api/notifications'), true, 'own-leads-only may call the bell')
eq(jobsOnlyMayCall('/api/tasks/count'), false, 'and a designer is still refused the count poll')
// Sports keeps no list; packaging and ZeeDesk do.
const { notifyApplies } = await import('../lib/notify.ts')
eq(['packaging', 'zeedesk', 'sports', 'nope'].map(notifyApplies), [true, true, false, false], 'bell only for packaging and ZeeDesk')
// What was marked read in a tab is laid over a list that arrives later.
eq(n.withLocalMark([{ id: 'a', title: 't', body: '', url: '/', at: new Date().toISOString(), read: false }], n.markOneRead(n.NO_MARK, 'a'))[0].read, true, 'local mark wins over a stale list')

// Only a page of this app opens from the panel.
for (const ok of ['/jobs/job_1', '/leads/quote-12', '/?tab=conversations&session=a&site=b', '/pipeline']) eq(n.safeNotifyUrl(ok), ok, `url kept: ${ok}`)
for (const bad of ['https://evil.example/x', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '', 'jobs/1', '/a b', '/' + 'x'.repeat(500)]) eq(n.safeNotifyUrl(bad), '/', `url refused: ${bad.slice(0, 24)}`)

// A stored row: one line each, clipped, small.
const T0 = Date.parse('2026-12-20T10:00:00.000Z')
const row = n.buildNotifyRow({ title: ' Design ready\nfor review: J-0042 ', body: 'x'.repeat(900), url: '/jobs/job_1', tag: 'job-job_1' }, T0, 'abc123')
eq(row.t, 'Design ready for review: J-0042', 'title is one trimmed line')
eq(row.b.length, 300, 'body clipped')
eq(row.u, '/jobs/job_1', 'url'); eq(row.g, 'job-job_1', 'tag'); eq(row.at, '2026-12-20T10:00:00.000Z', 'time')
eq(JSON.stringify(row).length < 700, true, 'a row stays small')
eq('g' in n.buildNotifyRow({ title: 'a', body: '', url: '/' }, T0, 'r'), false, 'no tag, no key')
eq(n.parseNotifyRow(JSON.stringify(row))?.id, row.id, 'round trip')
eq(n.parseNotifyRow('{"t":"x"}'), null, 'a row with no id is nothing')
eq(n.parseNotifyRow('not json'), null, 'bad json is nothing')
eq(n.parseNotifyRow(JSON.stringify({ ...row, u: 'https://evil.example' }))?.u, '/', 'a stored foreign link is not opened either')

// The fold: newest first, a week, at most 50, repeats once, read state.
const mk = (id: string, minsAgo: number, extra: Record<string, unknown> = {}) => ({ role: n.CRM_NOTIFY_ROLE, message: JSON.stringify({ id, t: `T ${id}`, b: `B ${id}`, u: `/x/${id}`, at: new Date(T0 - minsAgo * 60000).toISOString(), ...extra }) })
const readRow = (m: unknown) => ({ role: n.CRM_NOTIFY_READ_ROLE, message: JSON.stringify(m) })
let f = n.foldNotifications([mk('c', 1), mk('b', 5), mk('a', 10)], { nowMs: T0 })
eq(f.items.map((x) => x.id), ['c', 'b', 'a'], 'newest first')
eq(f.items.every((x) => !x.read), true, 'no mark: all unread'); eq(n.unreadCount(f.items), 3, 'unread count')
f = n.foldNotifications([mk('a', 10), mk('c', 1), mk('b', 5)], { nowMs: T0 })
eq(f.items.map((x) => x.id), ['c', 'b', 'a'], 'sorted by its own time whatever the row order')
f = n.foldNotifications([mk('c', 1), readRow({ upTo: new Date(T0 - 3 * 60000).toISOString(), ids: [] }), mk('b', 5), mk('a', 10)], { nowMs: T0 })
eq(f.items.map((x) => x.read), [false, true, true], 'read up to the mark, newer stays unread')
f = n.foldNotifications([readRow({ upTo: '', ids: ['b'] }), readRow({ upTo: new Date(T0).toISOString(), ids: [] }), mk('c', 1), mk('b', 5)], { nowMs: T0 })
eq(f.items.map((x) => x.read), [false, true], 'the NEWEST mark row wins (rows arrive newest first)')
f = n.foldNotifications([mk('old', 8 * 24 * 60), mk('new', 1)], { nowMs: T0 })
eq(f.items.map((x) => x.id), ['new'], 'older than a week is not listed')
f = n.foldNotifications(Array.from({ length: 80 }, (_, i) => mk(`n${i}`, i)), { nowMs: T0 })
eq(f.items.length, n.NOTIFY_MAX, 'at most 50'); eq(f.items[0].id, 'n0', 'the newest 50')
f = n.foldNotifications([mk('r2', 1, { t: 'Same', b: 'words', g: 'tag' }), mk('r1', 30, { t: 'Same', b: 'words', g: 'tag' }), mk('o', 40, { t: 'Same', b: 'words', g: 'other' })], { nowMs: T0 })
eq(f.items.map((x) => x.id), ['r2', 'o'], 'the same alert repeated is listed once, at its newest')
f = n.foldNotifications([{ role: 'user', message: 'hello' }, { role: n.CRM_NOTIFY_ROLE, message: 'garbage' }, mk('a', 1)], { nowMs: T0 })
eq(f.items.map((x) => x.id), ['a'], 'other roles and broken rows are skipped')
// Hidden contacts: the list is masked on the way out, the row is not changed.
f = n.foldNotifications([mk('a', 1, { t: 'jane@example.com replied', b: 'call 0300 1234567' })], { nowMs: T0, scrub: (s) => s.replace(/\S+@\S+/g, '[hidden]').replace(/[\d ]{7,}/g, ' [hidden]') })
eq(f.items[0].title.includes('jane@'), false, 'title masked'); eq(/\d{4}/.test(f.items[0].body), false, 'body masked')

// Read marks.
let mark = n.NO_MARK
mark = n.markOneRead(mark, 'a'); eq(mark.ids, ['a'], 'one read')
eq(n.markOneRead(mark, 'a') === mark, true, 'reading it again writes nothing')
eq(n.markOneRead(mark, '') === mark, true, 'no id, nothing')
eq(n.isRead(mark, { id: 'a', at: new Date(T0).toISOString() }), true, 'read by id')
eq(n.isRead(mark, { id: 'z', at: new Date(T0).toISOString() }), false, 'others are not')
const all = n.markAllRead(new Date(T0).toISOString())
eq(n.isRead(all, { id: 'z', at: new Date(T0 - 1).toISOString() }), true, 'mark all covers what came before')
eq(n.isRead(all, { id: 'z', at: new Date(T0 + 1).toISOString() }), false, 'and not what comes after')
let many = n.NO_MARK; for (let i = 0; i < 100; i++) many = n.markOneRead(many, `i${i}`)
eq(many.ids.length <= 60, true, 'the id list is bounded'); eq(many.ids.includes('i99'), true, 'and keeps the newest')
const merged = n.mergeMarks({ upTo: new Date(T0).toISOString(), ids: ['a'] }, { upTo: new Date(T0 - 5000).toISOString(), ids: ['b'] })
eq(merged.upTo, new Date(T0).toISOString(), 'merge keeps the later time'); eq(merged.ids, ['a', 'b'], 'and both id lists')
eq(n.parseReadMark('{"upTo":5,"ids":"x"}'), { upTo: '', ids: [] }, 'a broken mark reads as nothing read')

eq([0, 1, 9, 10, 250].map(n.badgeText), ['', '1', '9', '9+', '9+'], 'badge text')

console.log(fail ? `${fail} FAILED` : 'notify: all passed')
process.exit(fail ? 1 : 0)
