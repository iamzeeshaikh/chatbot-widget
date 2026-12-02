// Is this message body a quote form's notification rather than a person
// writing by hand? Pure, so the intake (lib/gmailintake.ts) and its tests share it.

// Field lines a quote form writes, with or without a colon, bold asterisks or
// the value on the next line; or a form's own footer. Two field lines, or one
// footer, and the message is a form, not a person writing by hand.
const FORM_LABEL_RE = /^\s*\*{0,2}\s*(full name|first name|last name|your name|name|business email|email address|e-?mail|phone number|phone|mobile|telephone|company( name)?|product( name| type)?|quantity|required quantity|qty|size|dimensions|length|width|height|depth|unit|units|material|print(ing)?|finish|wall|message|details|requirements|artwork)\s*\*{0,2}\s*(:|\s|$)/i
const FORM_FOOTER_RE = /^\s*(page url|product url|source page|submitted from|enquiry from page|sent from (the )?(form|website))\b/i
export function looksLikeFormBody(text: string): boolean {
  let hits = 0
  for (const line of String(text || '').split('\n')) {
    if (FORM_FOOTER_RE.test(line)) return true
    if (FORM_LABEL_RE.test(line) && ++hits >= 2) return true
  }
  return false
}
