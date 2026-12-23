'use client'

// The server folder of a design request (lib/designflow.ts cleanFolder): where
// the customer's files are, or where the designer should save, on the company
// file server. Sits under the files and the link, with a copy button. Plain
// text always; a link only when it is a web address. Kept with the page's own
// Save changes.

import { useState } from 'react'
import { Check, Copy, FolderOpen } from 'lucide-react'
import { linkHref, MAX_FOLDER_CHARS } from '@/lib/designflow'
import type { JobSkin } from './skin'

export default function ServerFolder({ saved, value, onChange, skin }: { saved: string; value: string; onChange: (folder: string) => void; skin: JobSkin }) {
  const [copied, setCopied] = useState(false)
  const href = saved ? linkHref(saved) : null
  const copy = () => {
    void navigator.clipboard?.writeText(saved).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500) }).catch(() => null)
  }
  return (
    <section className={`${skin.card} space-y-3`} aria-label="Server folder">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className={skin.head}>Server folder</h2>
        <span className={skin.muted}>where the files are, or where to save them</span>
      </div>
      {saved ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <FolderOpen size={16} className="shrink-0 text-gray-500" aria-hidden />
          {href
            ? <a className={skin.link} href={href} target="_blank" rel="noopener noreferrer">{saved}</a>
            : <code className="min-w-0 break-all rounded bg-gray-100 px-1.5 py-0.5 text-[13px] text-gray-800">{saved}</code>}
          <button type="button" className={skin.btnPlain} onClick={copy} aria-label="Copy the server folder">
            {copied ? <><Check size={13} aria-hidden />Copied</> : <><Copy size={13} aria-hidden />Copy</>}
          </button>
        </div>
      ) : (
        <p className={skin.muted} role="note">No folder given. Make one on the server and paste its link when you send the design.</p>
      )}
      <label className="block">
        <span className={skin.label}>{saved ? 'Change the folder' : 'Add the folder'}</span>
        <input className={skin.input} value={value} maxLength={MAX_FOLDER_CHARS} autoComplete="off" spellCheck={false}
          placeholder="\\server\folder\…  or  Z:\Designs\…  or  https://…" onChange={(e) => onChange(e.target.value)} />
        {value.trim() !== saved && <span className={`mt-1 block ${skin.muted}`}>Press Save changes at the top to keep it.</span>}
      </label>
    </section>
  )
}
