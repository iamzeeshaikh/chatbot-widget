import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { getMember } from '@/lib/auth'
import { agentMayWriteChat } from '@/lib/chataccess'
import { visitorGate } from '@/lib/visitorgate'
import { getMode, setMode } from '@/lib/mode'
import { recordReplyAuthor } from '@/lib/replyauthor'
import { getAssignment, setAssignment } from '@/lib/assignment'
import {
  ATTACHMENT_BUCKET, MAX_ATTACHMENT_BYTES, isAllowedMime,
  uniqueAttachmentPath, buildAttachmentMessage, AttachmentInfo,
} from '@/lib/attachment'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders })
}

// Handles attachment uploads from BOTH sides of a conversation:
//  - Visitor (cross-origin, no auth cookie): saved as a 'user' message.
//  - Agent (same-origin dashboard, authenticated): saved as an 'admin' message
//    and the conversation is flipped to human mode, mirroring /api/admin/reply.
// The file goes to the public chat-attachments bucket under a unique path, and
// its public URL is stored as a file message in chat_logs.
export async function POST(req: NextRequest) {
  try {
    const member = await getMember(req) // null for visitors
    const isAgent = !!member

    const form = await req.formData().catch(() => null)
    const file = form?.get('file')
    const siteId = String(form?.get('siteId') ?? '')
    const sessionId = String(form?.get('sessionId') ?? '')

    if (!(file instanceof File) || !siteId || !sessionId) {
      return NextResponse.json({ error: 'Missing file, siteId or sessionId' }, { status: 400, headers: corsHeaders })
    }
    // Agents: the chat's own site decides, never the form's word (lib/chataccess.ts).
    if (isAgent && !(await agentMayWriteChat(member, sessionId, siteId))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: corsHeaders })
    }
    // Visitors (14 Dec 2026): one of our sites, a visitor's own kind of session
    // (never a lead record or a reserved one) that is not another site's chat,
    // and the geo-block and IP blocklist /api/chat applies (lib/visitorgate.ts).
    // Before this anyone could drop a file "from the customer" into any chat or
    // lead record whose id they knew, naming any site.
    if (!isAgent) {
      const gate = await visitorGate(req, siteId, sessionId, { needSession: true })
      if (!gate.ok) {
        return gate.silent
          ? NextResponse.json({ error: 'Upload not available' }, { status: 403, headers: corsHeaders })
          : NextResponse.json({ error: gate.error }, { status: gate.status, headers: corsHeaders })
      }
    }
    // HARD LOCK (agents only): a chat assigned to another agent is exclusive —
    // block sending files too, not just text. Checked before the upload so we
    // don't store an orphan file. Visitors are never affected.
    if (isAgent && member) {
      const owner = await getAssignment(sessionId)
      if (owner && owner !== member.email) {
        return NextResponse.json({ error: 'locked', assignedTo: owner }, { status: 409, headers: corsHeaders })
      }
    }

    const mime = file.type || 'application/octet-stream'
    // An SVG can carry script and a visitor's file is opened by agents, so a
    // visitor may send pictures, PDFs and documents, never an SVG.
    if (!isAllowedMime(mime) || (!isAgent && /svg/i.test(mime))) {
      return NextResponse.json({ error: 'File type not allowed' }, { status: 415, headers: corsHeaders })
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      return NextResponse.json({ error: 'File too large (max 10MB)' }, { status: 413, headers: corsHeaders })
    }
    if (file.size === 0) {
      return NextResponse.json({ error: 'Empty file' }, { status: 400, headers: corsHeaders })
    }

    const path = uniqueAttachmentPath(siteId, sessionId, mime, file.name)
    const bytes = new Uint8Array(await file.arrayBuffer())

    const { error: upErr } = await supabase.storage
      .from(ATTACHMENT_BUCKET)
      .upload(path, bytes, { contentType: mime, upsert: false })
    if (upErr) {
      console.error('[Upload] storage error:', upErr.message)
      return NextResponse.json({ error: 'Upload failed' }, { status: 500, headers: corsHeaders })
    }

    const { data: pub } = supabase.storage.from(ATTACHMENT_BUCKET).getPublicUrl(path)
    const info: AttachmentInfo = {
      url: pub.publicUrl,
      name: file.name || 'file',
      mime,
      size: file.size,
    }

    const role = isAgent ? 'admin' : 'user'
    // For agent uploads, set created_at explicitly so the reply-author row can
    // pair to it by identical timestamp (mirrors /api/admin/reply).
    const at = new Date().toISOString()
    const { error: logErr } = await supabase.from('chat_logs').insert({
      site_id: siteId,
      session_id: sessionId,
      role,
      message: buildAttachmentMessage(info),
      ...(isAgent ? { created_at: at } : {}),
    })
    if (logErr) {
      console.error('[Upload] chat_logs error:', logErr.message)
      return NextResponse.json({ error: 'Could not save message' }, { status: 500, headers: corsHeaders })
    }

    // An agent sending a file takes over the conversation, like a text reply,
    // and the reply is attributed to them for the Performance dashboard.
    if (isAgent && member) {
      await recordReplyAuthor(sessionId, siteId, member, at)
      if ((await getMode(sessionId)) !== 'human') {
        await setMode(sessionId, siteId, 'human')
      }
      // Sending a file also claims (locks) an unassigned chat, like a text reply.
      if (!(await getAssignment(sessionId))) {
        await setAssignment(sessionId, siteId, member.email)
      }
    }

    return NextResponse.json({ ok: true, role, file: info }, { headers: corsHeaders })
  } catch (err) {
    console.error('[Upload] unhandled error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders })
  }
}
