// Reads and writes the email template rows (lib/emailtemplates.ts holds every
// rule). One small read of one reserved session; one insert per save.
import { supabase } from './supabase'
import { REMINDER_SITE } from './reminders'
import { CRM_EMAIL_TEMPLATE_ROLE, EMAIL_TEMPLATE_SESSION, parseTemplateRow, type TemplateRow } from './emailtemplates'

/** Every stored revision, oldest first. Null when the read failed. */
export async function loadTemplateRows(): Promise<TemplateRow[] | null> {
  const { data, error } = await supabase.from('chat_logs')
    .select('message, created_at')
    .eq('site_id', REMINDER_SITE).eq('session_id', EMAIL_TEMPLATE_SESSION).eq('role', CRM_EMAIL_TEMPLATE_ROLE)
    .order('created_at', { ascending: true }).limit(2000)
  if (error) return null
  const out: TemplateRow[] = []
  for (const r of data ?? []) { const t = parseTemplateRow(r.message); if (t) out.push(t) }
  return out
}

export async function writeTemplateRow(row: TemplateRow): Promise<string | null> {
  const { error } = await supabase.from('chat_logs').insert({
    site_id: REMINDER_SITE, session_id: EMAIL_TEMPLATE_SESSION, role: CRM_EMAIL_TEMPLATE_ROLE, message: JSON.stringify(row),
  })
  return error?.message ?? null
}
