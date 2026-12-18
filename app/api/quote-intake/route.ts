import { NextRequest, NextResponse } from 'next/server'
import { ATTACHMENT_BUCKET, MAX_ATTACHMENT_BYTES, buildAttachmentMessage, isAllowedMime, parseAttachment, uniqueAttachmentPath, type AttachmentInfo } from '@/lib/attachment'
import { supabase } from '@/lib/supabase'
import { QUOTE_TAG, CHECKOUT_TAG, siteIdFromQuoteCode, isLikelySpamQuote, isMerchantTestOrder, isCheckoutOrder, checkoutOrderNumber, normalizeQuoteBody, isSameQuoteBody, customerNameFromBody, isGarbageName, nameFromForwardHeader, isMachineMail, isTestSubmission, gluedFormFields, quoteSessionId } from '@/lib/quoteintake'
import { isRetiredLeadSite, siteWorkspace, workspaceKind } from '@/lib/workspaces'
import { findSameCustomerLead, writeSameCustomerNote, sameCustomerNote, SAME_CUSTOMER_DAYS } from '@/lib/samecustomer'
import { sendPushToWorkspace } from '@/lib/push'
import { recordIntakeDrop } from '@/lib/intakedrop'
import { recordIntakeLag } from '@/lib/intakelag'
import { phoneFromText } from '@/lib/identity'
import { CRM_EMAIL_IN_ROLE, splitQuoted } from '@/lib/emailreply'
import { safeEqual } from '@/lib/safeequal'

export const dynamic = 'force-dynamic'

// Ingest a custom-quote lead pushed by the Google Apps Script Gmail watcher
// (scripts/quote-intake-apps-script.gs) — the Script does all the reading of
// the user's own Gmail; this endpoint never touches Gmail itself, it only
// accepts already-parsed fields over a shared secret. Never used by the
// widget or any browser — server-to-server only.
// The quote form's ARTWORK file used to die in the Gmail inbox: the Apps
// Script forwarded only the text, so the record said "(attached)" about a file
// nobody in ZeeOps could open (found via a real lead, 2026-09-04). The script
// now sends the attachments base64-encoded alongside, and they are stored
// EXACTLY as a chat upload is — same bucket, same {"__file":…} row on the
// lead's session — so the record's Files panel and timeline need no new code.
//
// Deduped by name+size against the rows already on the session, because the
// same form is routinely submitted twice with the same artwork, and the
// same-day merge path deliberately funnels those into one lead.
const MAX_INTAKE_FILES = 5

interface IntakeFile { name: string; mime: string; bytes: Buffer }

function parseIntakeAttachments(raw: unknown): IntakeFile[] {
  if (!Array.isArray(raw)) return []
  const out: IntakeFile[] = []
  for (const a of raw.slice(0, MAX_INTAKE_FILES)) {
    const name = typeof a?.name === 'string' ? a.name.slice(0, 200) : ''
    const mime = typeof a?.mime === 'string' ? a.mime : ''
    const data = typeof a?.data === 'string' ? a.data : ''
    if (!name || !data || !isAllowedMime(mime)) continue
    let bytes: Buffer
    try { bytes = Buffer.from(data, 'base64') } catch { continue }
    if (bytes.length === 0 || bytes.length > MAX_ATTACHMENT_BYTES) continue
    out.push({ name, mime, bytes })
  }
  return out
}

async function storeIntakeAttachments(siteId: string, leadId: string, files: IntakeFile[], createdAt: string): Promise<void> {
  if (files.length === 0) return
  const sessionId = `quote-${leadId}`
  const { data: existing } = await supabase.from('chat_logs')
    .select('message').eq('session_id', sessionId).eq('role', 'user').limit(200)
  const have = new Set((existing ?? [])
    .map((r) => parseAttachment(r.message))
    .filter((f): f is AttachmentInfo => !!f)
    .map((f) => `${f.name}|${f.size}`))
  for (const f of files) {
    if (have.has(`${f.name}|${f.bytes.length}`)) continue
    const path = uniqueAttachmentPath(siteId, sessionId, f.mime, f.name)
    const { error: upErr } = await supabase.storage.from(ATTACHMENT_BUCKET)
      .upload(path, f.bytes, { contentType: f.mime, upsert: false })
    if (upErr) { console.error('[quote-intake] attachment upload failed:', upErr.message); continue }
    const { data: pub } = supabase.storage.from(ATTACHMENT_BUCKET).getPublicUrl(path)
    await supabase.from('chat_logs').insert([{
      session_id: sessionId, site_id: siteId, role: 'user',
      message: buildAttachmentMessage({ url: pub.publicUrl, name: f.name, mime: f.mime, size: f.bytes.length }),
      created_at: createdAt,
    }])
  }
}

export async function POST(req: NextRequest) {
  const secret = req.headers.get('x-quote-secret')
  if (!secret || !safeEqual(secret, process.env.QUOTE_INTAKE_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await req.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })

  const { siteCode, name, email, phone, product, message, receivedAt } = body

  // The intake script parked a thread in ZeeOps/Unmatched (a checkout from a
  // store it cannot place, or a post that kept failing). That label used to be
  // the only trace, and leads sat in it unseen for weeks. Now every one is
  // recorded and pushed to the dashboard the moment it happens.
  if (body.alert === true) {
    const alertSite = typeof siteCode === 'string' ? siteIdFromQuoteCode(siteCode) : null
    const subject = typeof body.subject === 'string' ? body.subject.slice(0, 200) : '(no subject)'
    const why = typeof body.why === 'string' ? body.why.slice(0, 300) : 'could not be read'
    await recordIntakeDrop({ siteId: alertSite ?? 'unknown', reason: 'unmatched', detail: why, excerpt: subject })
    await sendPushToWorkspace((alertSite && siteWorkspace(alertSite)) || 'packaging', {
      title: 'Enquiry stuck in Gmail', body: `${subject} — ${why}. Check the ZeeOps/Unmatched label.`,
      url: '/', tag: `intake-unmatched-${subject.slice(0, 40)}`,
    }).catch(() => undefined)
    return NextResponse.json({ success: true, alerted: true })
  }

  const siteId = typeof siteCode === 'string' ? siteIdFromQuoteCode(siteCode) : null
  if (!siteId) return NextResponse.json({ error: `Unknown siteCode: ${siteCode}` }, { status: 400 })

  // Partnership ended for this site: accept silently without inserting, same
  // as the spam path — the Apps Script has already labeled the thread
  // Processed and must not retry. Existing leads are untouched.
  if (isRetiredLeadSite(siteId)) {
    await recordIntakeDrop({
      siteId, reason: 'retired',
      name: typeof name === 'string' ? name : undefined,
      email: typeof email === 'string' ? email : undefined,
      phone: typeof phone === 'string' ? phone : undefined,
      product: typeof product === 'string' ? product : undefined,
      excerpt: typeof message === 'string' ? message : undefined,
    })
    return NextResponse.json({ success: true, retired: true })
  }

  // A form that glues label to value ("Emailtommy@gmail.com") must not leave
  // the label in the stored address — see gluedFormFields.
  const glued = gluedFormFields(typeof message === 'string' ? message : '', typeof email === 'string' ? email : '')
  const cleanEmail = glued?.email ?? (typeof email === 'string' ? email.trim() : '')
  // The phone as a number, not as whatever text shared its line on the form:
  // "Phone (optional): 6154306952" used to be stored as "(optional): 6154306952"
  // and every call to it failed. The presence check below still looks at the
  // RAW value, so a submission whose phone field held junk is stored (without
  // a phone) rather than refused — a 400 here would make the Apps Script retry
  // it on every run for ever.
  const rawPhone = (typeof phone === 'string' ? phone.trim() : '') || (glued?.phone ?? '')
  const cleanPhone = phoneFromText(rawPhone) ?? ''
  // `unreadable`: a site-labelled enquiry in which the script found no email
  // or phone. It is still a lead — the team opens it in Gmail — so it is
  // stored and flagged rather than refused into ZeeOps/Unmatched.
  const unreadable = body.unreadable === true
  if (!cleanEmail && !rawPhone && !unreadable) {
    return NextResponse.json({ error: 'email or phone required' }, { status: 400 })
  }

  const bodyText = typeof message === 'string' ? message.trim() : ''
  // A name that is one of OUR site names is the intake script mis-reading the
  // mail's heading; the customer's real name is on the form's own Name line.
  const { data: siteNameRows } = await supabase.from('sites').select('name')
  const brandNames = new Set((siteNameRows ?? []).map((r) => String(r.name ?? '').trim().toLowerCase()).filter(Boolean))
  const rawName = glued?.name ?? (typeof name === 'string' ? name.trim() : '')
  // A brand name or a line the parser grabbed by mistake is not the customer's
  // name: the form's own Name line, else the forwarded From: header, else none.
  const leadName = (!rawName || brandNames.has(rawName.toLowerCase()) || isGarbageName(rawName))
    ? (customerNameFromBody(bodyText) ?? nameFromForwardHeader(bodyText) ?? '')
    : rawName
  const files = parseIntakeAttachments(body.attachments)
  const createdAt = typeof receivedAt === 'string' && !isNaN(new Date(receivedAt).getTime())
    ? receivedAt : new Date().toISOString()

  // Google Merchant Center's Storebot test orders (lib/quoteintake.ts). On
  // 14 Sep 2026 seventeen of them reached one site's checkout in a day and sat
  // in the pipeline as "John Smith" checkout leads. They must never count —
  // but the SITE must keep answering them normally, because a checkout that
  // fails for Storebot gets the Shopping listings flagged. So the refusal lives
  // here, in the CRM, after the order has already succeeded, and it is recorded
  // like every other drop rather than vanishing.
  const machine = isMachineMail(cleanEmail, bodyText)
  if (machine) {
    await recordIntakeDrop({ siteId, reason: 'spam', at: createdAt, detail: machine, email: cleanEmail || undefined, excerpt: bodyText })
    return NextResponse.json({ success: true, spam: true })
  }

  const probe = isTestSubmission(rawName, cleanEmail, cleanPhone, bodyText)
  if (probe) {
    await recordIntakeDrop({ siteId, reason: 'spam', at: createdAt, detail: `test submission: ${probe}`, name: leadName || undefined, email: cleanEmail || undefined, excerpt: bodyText })
    return NextResponse.json({ success: true, spam: true })
  }

  if (isMerchantTestOrder(cleanEmail)) {
    await recordIntakeDrop({
      siteId, reason: 'spam', at: createdAt, detail: 'Google Merchant Center test order (Storebot)',
      name: leadName || undefined, email: cleanEmail || undefined,
      phone: cleanPhone || undefined, excerpt: bodyText,
    })
    return NextResponse.json({ success: true, spam: true })
  }

  // Bot spam hits these WordPress quote-forms directly (crypto/loan/casino
  // promo content) and still carries a real site label since the visitor
  // labels the whole notification thread, not each individual message.
  // Silently accept without inserting — the Script already labeled it
  // Processed, so it won't retry.
  if (isLikelySpamQuote(bodyText, cleanPhone)) {
    // Recorded, not vanished. The filter is deliberately aggressive and a
    // genuine customer can trip it; this row is the only way anybody would
    // ever find out.
    await recordIntakeDrop({
      siteId, reason: 'spam', at: createdAt,
      name: leadName || undefined, email: cleanEmail || undefined,
      phone: cleanPhone || undefined,
      product: typeof product === 'string' ? product : undefined,
      excerpt: bodyText,
    })
    return NextResponse.json({ success: true, spam: true })
  }

  // Idempotency safety net: a lead can also be manually forwarded into its
  // label days or weeks after the original submission (or the Script can
  // re-run on the same message), landing the exact same content twice under
  // different-looking metadata. Compare the customer-typed text itself
  // (stripped of forward headers/footer, case-folded) against every prior
  // submission from this email on this site — not just a recent time window,
  // since a genuine second inquiry always has different wording, but a
  // forward-duplicate never does regardless of the gap. Compared
  // case-insensitively — the same person's email can arrive differently
  // capitalized across a forward vs. the original submission.
  // A cart checkout is still a lead worth recording, it just isn't one the
  // buying partner sourced — so it gets its own tag and, through that, stays
  // out of the Billing tab while still counting everywhere else.
  const tag = isCheckoutOrder(bodyText) ? CHECKOUT_TAG : QUOTE_TAG

  // Checkout orders dedupe on the order number, not the body text — see
  // checkoutOrderNumber for why the text comparison can't catch a forwarded
  // copy of the same order.
  const orderNo = tag === CHECKOUT_TAG ? checkoutOrderNumber(bodyText) : null
  if (orderNo) {
    // What to look for in a stored message. A Woo number is bare digits and
    // needs its "#" back or "6467" would also match a price or a phone; a COD
    // id ("SCB-1787700487431") is already unique enough to search as it stands,
    // and never appears with a "#" in front of it.
    const needle = /^\d+$/.test(orderNo) ? `#${orderNo}` : orderNo
    const { data: sameOrder } = await supabase
      .from('leads')
      .select('id')
      .eq('site_id', siteId)
      .ilike('message', `${CHECKOUT_TAG}%`)
      .ilike('message', `%${needle}%`)
      .limit(1)
    if (sameOrder && sameOrder.length > 0) {
      await recordIntakeDrop({
        siteId, reason: 'duplicate', at: createdAt, detail: `same order ${orderNo}`,
        name: leadName || undefined, email: cleanEmail || undefined,
        phone: cleanPhone || undefined, excerpt: bodyText,
        mergedInto: sameOrder[0].id,
      })
      return NextResponse.json({ success: true, deduped: true })
    }
  }

  if (cleanEmail) {
    const normalized = normalizeQuoteBody(`${tag}${bodyText}`)
    const { data: candidates } = await supabase
      .from('leads')
      .select('id, message')
      .eq('site_id', siteId)
      .ilike('email', cleanEmail)
      .ilike('message', `${tag}%`)
    const dupe = (candidates ?? []).find((c) => isSameQuoteBody(normalizeQuoteBody(c.message ?? ''), normalized))
    if (dupe) {
      await recordIntakeDrop({
        siteId, reason: 'duplicate', at: createdAt, detail: 'identical body already stored',
        name: leadName || undefined, email: cleanEmail || undefined,
        phone: cleanPhone || undefined, excerpt: bodyText, mergedInto: dupe.id,
      })
      return NextResponse.json({ success: true, deduped: true })
    }
  }

  // Same person, same site, same day = ONE enquiry, however many times the form
  // was submitted. Customers routinely send the identical form two or three
  // times within minutes, attaching a different artwork file each go (and
  // sometimes fixing a typo in between). The body comparison above can't catch
  // those: the upload URL sits ABOVE the `---` footer, so it lands inside the
  // compared text and is different every time. A genuine second enquiry from
  // the same customer on the same day to the same site is vanishingly rare
  // next to that — 39 such rows across 1,020 leads were all repeat submissions.
  //
  // The fullest version wins: the first submission is often the one WITHOUT
  // the artwork attached, so a longer follow-up replaces the stored text
  // rather than being thrown away. The lead keeps its id, status and original
  // timestamp.
  // A customer REPLYING to us (owner, 2026-10-26: Lone Sorensen answered the
  // site's acknowledgement with "only 4 boxes, can that be done?" and it never
  // reached ZeeOps — it was folded away as a same-day duplicate). Hand-written
  // text, no form fields, from someone who already has a lead on this site in
  // the last 30 days: it goes on THAT lead's timeline as an inbound email and
  // the team is told. Not a new lead, not dropped.
  if (cleanEmail && tag === QUOTE_TAG) {
    let visible = bodyText
    try { visible = splitQuoted(bodyText).visible || bodyText } catch { /* keep */ }
    // A plain-text reply quotes our acknowledgement WITHOUT ">" markers, so
    // splitQuoted keeps it whole and its form lines read as a new submission
    // (Shereen, 29 Oct 2026: her bottle and jar sizes were dropped as a
    // same-day duplicate). Our own acknowledgement under an "On … wrote:" line
    // is a sure boundary.
    const ack = bodyText.match(/(?:^|\n)[^\S\n]*(?:"?>\s*)?On\b[^\n]{4,200}?(?:\n[^\n]{0,160}?)?\bwrote:\s*\n/i)
    if (ack && ack.index! > 0 && /A (real )?person (on our team )?reads every|What you sent us:/i.test(bodyText.slice(ack.index!))) {
      visible = bodyText.slice(0, ack.index!).trim() || visible
    }
    const formLines = visible.split('\n').filter((l) => /^\s*(full name|name|e-?mail|email address|phone|product|quantity|size|length|width|height|unit|material|print(ing)?|company|message|wall|finish)\s*:/i.test(l)).length
    if (formLines < 2 && visible.trim().length > 0) {
      const since = new Date(Date.now() - 30 * 864e5).toISOString()
      const { data: prior } = await supabase.from('leads').select('id').eq('site_id', siteId).ilike('email', cleanEmail)
        .gte('created_at', since).order('created_at', { ascending: false }).limit(1)
      const lead = prior?.[0]
      if (lead) {
        const sessionId = `quote-${lead.id}`
        const key = `intake-reply-${createdAt}-${visible.replace(/\s+/g, ' ').trim().slice(0, 60)}`
        const { data: seen } = await supabase.from('chat_logs').select('id').eq('session_id', sessionId).eq('role', CRM_EMAIL_IN_ROLE)
          .like('message', `%${key.replace(/[%_]/g, '')}%`).limit(1)
        if (!seen?.length) {
          const subj = typeof body.subject === 'string' ? body.subject.slice(0, 200) : 'Reply'
          await supabase.from('chat_logs').insert({ session_id: sessionId, site_id: siteId, role: CRM_EMAIL_IN_ROLE, message: JSON.stringify({
            gmailId: key.replace(/[%_]/g, ''), threadId: '', messageId: '', inReplyTo: null, from: cleanEmail, fromName: leadName || null,
            to: '', subject: subj, body: visible.trim().slice(0, 8000), quoted: null, snippet: visible.replace(/\s+/g, ' ').trim().slice(0, 140),
            at: createdAt, direction: 'inbound',
          }) })
          await sendPushToWorkspace(siteWorkspace(siteId) || 'packaging', {
            title: `Customer replied — ${leadName || cleanEmail}`, body: visible.replace(/\s+/g, ' ').trim().slice(0, 140),
            url: `/leads/${encodeURIComponent(sessionId)}`, tag: `reply-${lead.id}`,
          })
        }
        // The files that came with the reply (artwork, a dieline) go on the
        // lead too. They used to be dropped here: Tony Overstake's hang tag
        // PDF, 4 Dec 2026, reached the mailbox and never the record.
        await storeIntakeAttachments(siteId, lead.id, files, createdAt)
        return NextResponse.json({ success: true, deduped: true, reply: true, files: files.length })
      }
    }
  }

  if (cleanEmail && tag === QUOTE_TAG) {
    const dayStart = `${createdAt.slice(0, 10)}T00:00:00Z`
    const dayEnd = new Date(new Date(dayStart).getTime() + 86400000).toISOString()
    const { data: sameDay } = await supabase
      .from('leads')
      .select('id, message, phone, name')
      .eq('site_id', siteId)
      .ilike('email', cleanEmail)
      .ilike('message', `${QUOTE_TAG}%`)
      .gte('created_at', dayStart)
      .lt('created_at', dayEnd)
      .order('created_at', { ascending: true })
      .limit(1)
    const existing = sameDay?.[0]
    if (existing) {
      const incoming = `${tag}${bodyText}`
      // The second submission is kept, not thrown away: the longer text leads
      // and the other one follows it, and a phone or name the lead lacks is
      // filled in. Waves Ultrasound, 7 Dec 2026: an email and the site form
      // three minutes apart; the form's phone number and choices were dropped.
      const had = existing.message ?? ''
      const squash = (v: string) => v.replace(/\s+/g, ' ').trim()
      const patch: Record<string, string> = {}
      if (!squash(had).includes(squash(bodyText).slice(0, 200))) {
        const [first, second] = incoming.length > had.length ? [incoming, had.replace(/^\[[^\]]+\]\s*/, '')] : [had, bodyText]
        patch.message = `${first}\n\n(The same customer also sent this the same day:)\n${second}`.slice(0, 20000)
      } else if (incoming.length > had.length) patch.message = incoming
      if (!existing.phone && cleanPhone) patch.phone = cleanPhone
      if (!existing.name && leadName) patch.name = leadName
      if (Object.keys(patch).length) await supabase.from('leads').update(patch).eq('id', existing.id)
      await storeIntakeAttachments(siteId, existing.id, files, createdAt)
      await recordIntakeDrop({
        siteId, reason: 'duplicate', at: createdAt, detail: 'same customer, same site, same day',
        name: leadName || undefined, email: cleanEmail || undefined,
        phone: cleanPhone || undefined, excerpt: bodyText, mergedInto: existing.id,
      })
      return NextResponse.json({ success: true, deduped: true })
    }
  }

  // Same customer, same site, a NEW form 1–30 days after their first one
  // (ported from WizPack, lib/samecustomercore.ts): it goes on the open lead's
  // timeline instead of becoming a second lead. Packaging and ZeeDesk only;
  // sports is unchanged. Any failure here falls through to a new lead.
  const intakeWs = siteWorkspace(siteId)
  if (cleanEmail && tag === QUOTE_TAG && intakeWs && workspaceKind(intakeWs) === 'packaging') {
    try {
      const target = await findSameCustomerLead(siteId, cleanEmail, createdAt)
      if (target) {
        const sessionId = quoteSessionId(target.id)
        const key = `same-form-${createdAt}`
        const text = bodyText.trim().slice(0, 20000)
        const { data: prior } = await supabase.from('chat_logs').select('message').eq('session_id', sessionId).eq('role', CRM_EMAIL_IN_ROLE)
          .order('created_at', { ascending: false }).limit(200)
        const norm = normalizeQuoteBody(`${QUOTE_TAG}${text}`)
        const seen = (prior ?? []).some((r) => {
          try {
            const o = JSON.parse(r.message)
            return String(o.gmailId ?? '') === key || (!!o.body && isSameQuoteBody(normalizeQuoteBody(`${QUOTE_TAG}${String(o.body)}`), norm))
          } catch { return false }
        })
        if (!seen) {
          const subj = typeof body.subject === 'string' && body.subject.trim() ? body.subject.slice(0, 200) : 'Quote form again (same customer)'
          await supabase.from('chat_logs').insert({ session_id: sessionId, site_id: siteId, role: CRM_EMAIL_IN_ROLE, message: JSON.stringify({
            gmailId: key, threadId: '', messageId: '', inReplyTo: null, from: cleanEmail, fromName: leadName || null,
            to: '', subject: subj, body: text, quoted: null, snippet: text.replace(/\s+/g, ' ').trim().slice(0, 140),
            at: createdAt, direction: 'inbound',
          }) })
          const { data: row } = await supabase.from('leads').select('name, phone').eq('id', target.id).maybeSingle()
          const patch: Record<string, string> = {}
          if (row && !String(row.phone ?? '').trim() && cleanPhone) patch.phone = cleanPhone
          if (row && !String(row.name ?? '').trim() && leadName) patch.name = leadName
          if (Object.keys(patch).length) await supabase.from('leads').update(patch).eq('id', target.id)
          await writeSameCustomerNote(sessionId, siteId, sameCustomerNote())
          await recordIntakeDrop({
            siteId, reason: 'duplicate', at: createdAt, detail: `same customer, same site, within ${SAME_CUSTOMER_DAYS} days: sent the quote form again; kept on the first lead`,
            name: leadName || undefined, email: cleanEmail, phone: cleanPhone || undefined, excerpt: bodyText, mergedInto: target.id,
          })
          await sendPushToWorkspace(intakeWs, {
            title: `Same customer sent the form again — ${leadName || cleanEmail}`, body: text.replace(/\s+/g, ' ').trim().slice(0, 140),
            url: `/leads/${encodeURIComponent(sessionId)}`, tag: `same-form-${target.id}`,
          }).catch(() => undefined)
        }
        await storeIntakeAttachments(siteId, target.id, files, createdAt)
        return NextResponse.json({ success: true, deduped: true, sameCustomer: target.id })
      }
    } catch (e) {
      console.error('[quote-intake] same-customer check failed, filing a new lead:', e instanceof Error ? e.message : e)
    }
  }

  // No address to dedupe on, and the daily catch-up re-reads two days of
  // mail: the same unreadable enquiry must not become a lead per pass.
  if (unreadable && !cleanEmail && !rawPhone) {
    const normalized = normalizeQuoteBody(`${tag}${bodyText}`)
    const { data: prior } = await supabase.from('leads').select('id, message')
      .eq('site_id', siteId).is('email', null).is('phone', null).ilike('message', `${tag}%`)
      .gte('created_at', new Date(new Date(createdAt).getTime() - 60 * 86400000).toISOString()).limit(200)
    const dupe = (prior ?? []).find((c) => isSameQuoteBody(normalizeQuoteBody(c.message ?? ''), normalized))
    if (dupe) {
      await recordIntakeDrop({ siteId, reason: 'duplicate', at: createdAt, detail: 'same unreadable enquiry already stored', excerpt: bodyText, mergedInto: dupe.id })
      return NextResponse.json({ success: true, deduped: true })
    }
  }

  const { data: inserted, error } = await supabase.from('leads').insert([{
    site_id: siteId,
    name: leadName || null,
    email: cleanEmail || null,
    phone: cleanPhone || null,
    message: `${tag}${bodyText}`,
    // A hand-written email has no product line, and the form reader then offers
    // its first sentence ("I hope you are well", "My name is Brandon, and…").
    // A greeting or a full sentence is not a product: store none and let the
    // message speak (Emma Reardon 27 Nov, Brandon Parker 30 Nov 2026).
    product: typeof product === 'string' && product.trim() && product.trim().length <= 70
      && !/^(hi|hello|hey|dear|greetings|good (morning|afternoon|evening)|i hope|hope you|my name is|i am|i'm|we are|we're|we have|i have|i would|i was|please|thank)\b/i.test(product.trim())
      ? product.trim() : null,
    created_at: createdAt,
  }]).select('id').single()

  if (error) {
    console.error('[quote-intake] insert failed:', error.message)
    return NextResponse.json({ error: 'Insert failed' }, { status: 500 })
  }
  if (inserted?.id) await storeIntakeAttachments(siteId, inserted.id, files, createdAt)
  // A lead's created_at is the date on the customer's email, so a lead that
  // took hours to reach us looks, forever afterwards, exactly like one that
  // arrived instantly. Note the gap while we still know it — this is the only
  // record that an agent who says "it is not on the portal yet" is right.
  if (inserted?.id) {
    await recordIntakeLag({
      siteId, leadId: inserted.id, sentAt: createdAt,
      name: leadName || undefined, email: cleanEmail || undefined,
      product: typeof product === 'string' ? product.trim() || undefined : undefined,
    })
  }
  if (inserted?.id && unreadable && !cleanEmail && !rawPhone) {
    await sendPushToWorkspace(siteWorkspace(siteId) || 'packaging', {
      title: 'New enquiry needs a look', body: `${leadName || 'An enquiry'} — no email or phone could be read. Open it in Gmail.`,
      url: `/leads/quote-${inserted.id}`, tag: `intake-unreadable-${inserted.id}`,
    }).catch(() => undefined)
  }
  return NextResponse.json({ success: true })
}
