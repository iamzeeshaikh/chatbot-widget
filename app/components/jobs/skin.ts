// The class names the shared Jobs pieces (DesignPanel, ServerFolder,
// RequestFiles) are drawn with, so the same component sits in the ZeeOps job
// page and in the ZeeDesk one and looks native in each.

export interface JobSkin {
  card: string
  head: string
  label: string
  input: string
  textarea: string
  muted: string
  link: string
  btnPrimary: string
  btnPlain: string
  btnDanger: string
  /** A short note box: tone ok / warn / bad. */
  note: Record<'ok' | 'warn' | 'bad' | 'info', string>
}

export const ZEEOPS_SKIN: JobSkin = {
  card: 'rounded-xl border border-gray-200 bg-white p-4',
  head: 'text-sm font-bold text-gray-800',
  label: 'block text-[11px] font-semibold uppercase tracking-wide text-gray-500 mb-1',
  input: 'w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
  textarea: 'w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
  muted: 'text-xs text-gray-500',
  link: 'font-semibold text-blue-700 hover:underline break-all',
  btnPrimary: 'inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50',
  btnPlain: 'inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-50',
  btnDanger: 'inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50',
  note: {
    ok: 'rounded-lg border border-emerald-300 bg-emerald-100 px-3 py-2 text-sm text-emerald-700',
    warn: 'rounded-lg border border-amber-300 bg-amber-100 px-3 py-2 text-sm text-amber-700',
    bad: 'rounded-lg border border-red-300 bg-red-100 px-3 py-2 text-sm text-red-700',
    info: 'rounded-lg border border-blue-300 bg-blue-100 px-3 py-2 text-sm text-blue-700',
  },
}
