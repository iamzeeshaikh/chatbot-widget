// The addresses already on a lead's email conversation: everyone who wrote to
// us on it and everyone they copied. lib/recipients.ts lets an agent copy
// these people (and reply to them) without being an admin.
//
// One small read per send: this lead's inbound email rows only.
import { supabase } from './supabase'
import { CRM_EMAIL_IN_ROLE, parseCrmEmailIn } from './emailreply'

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g

export async function conversationAddresses(leadId: string): Promise<string[]> {
  const { data } = await supabase.from('chat_logs').select('message')
    .eq('session_id', leadId).eq('role', CRM_EMAIL_IN_ROLE).order('created_at', { ascending: false }).limit(200)
  const out = new Set<string>()
  for (const r of data ?? []) {
    const e = parseCrmEmailIn(r.message)
    if (!e) continue
    for (const a of `${e.from ?? ''} ${e.cc ?? ''}`.match(EMAIL) ?? []) out.add(a.toLowerCase())
  }
  return [...out]
}
