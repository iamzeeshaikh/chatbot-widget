'use client'

// ZeeDesk: record a WhatsApp voice note in the browser.
//
// WhatsApp takes a voice note as OGG with the opus codec, one channel. It does
// not take webm (what Chrome's own recorder writes) and it refuses Chrome's
// audio/mp4 too. So the browser's recorder is not used at all: opus-recorder
// runs libopus in a worker and writes a real mono OGG/opus file, which is the
// format a phone sends. The worker is served from /opus/encoderWorker.min.js.
//
// The hook owns the microphone; the two small pieces below draw the button and
// the bar that replaces it while the microphone is live. The finished file is
// handed to the composer as an ordinary attachment, so it travels through the
// same upload and send as any other file.

import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Mic, Square, Trash2 } from 'lucide-react'
import { BTN_DANGER, BTN_PLAIN } from './ui'

const OPUS_WORKER = '/opus/encoderWorker.min.js'
export const VOICE_NOTE_NAME = 'voice-note.ogg'
type Recorder = InstanceType<typeof import('opus-recorder').default>

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

export interface VoiceNote {
  recording: boolean
  /** Between the press and the first sound: the encoder loads, the browser asks for the microphone. */
  starting: boolean
  seconds: number
  start: () => Promise<void>
  /** `keep` false throws the recording away. */
  stop: (keep: boolean) => void
  /** Fetch the encoder ahead of the press, so recording starts at once. */
  warm: () => void
}

export function useVoiceNote(onRecorded: (file: File) => void, onError: (text: string) => void): VoiceNote {
  const [recording, setRecording] = useState(false)
  const [starting, setStarting] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const rec = useRef<Recorder | null>(null)
  const keep = useRef(true)
  const busy = useRef(false)
  const alive = useRef(true)

  useEffect(() => {
    if (!recording) return
    const t = setInterval(() => setSeconds((v) => v + 1), 1000)
    return () => clearInterval(t)
  }, [recording])

  // The microphone is never left open behind a closed screen.
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      keep.current = false
      try { rec.current?.stop() } catch { /* already stopped */ }
      rec.current = null
    }
  }, [])

  const warm = useCallback(() => {
    void import('opus-recorder').catch(() => {})
    void fetch(OPUS_WORKER).catch(() => {})
  }, [])

  const start = useCallback(async () => {
    if (busy.current || rec.current) return
    busy.current = true
    setStarting(true)
    onError('')
    try {
      let Ctor: typeof import('opus-recorder').default
      try {
        Ctor = (await import('opus-recorder')).default
      } catch {
        onError('The voice recorder could not be loaded. Attach an audio file instead.')
        return
      }
      // Asked for here first, so a refusal becomes a sentence the agent can act on.
      try {
        const probe = await navigator.mediaDevices.getUserMedia({ audio: true })
        probe.getTracks().forEach((t) => t.stop())
      } catch (e) {
        const name = (e as { name?: string } | null)?.name ?? ''
        onError(name === 'NotAllowedError'
          ? 'Your browser is blocking the microphone. Allow it from the padlock in the address bar, then try again.'
          : name === 'NotFoundError' || name === 'NotReadableError' || name === 'OverconstrainedError'
            ? 'No working microphone was found. Check which microphone is selected in your computer’s sound settings.'
            : 'The microphone could not be opened.')
        return
      }
      if (!alive.current) return
      // Speech, not music: one channel at 16 kHz keeps a minute under 100 KB.
      const r = new Ctor({ encoderPath: OPUS_WORKER, numberOfChannels: 1, encoderSampleRate: 16000, encoderApplication: 2048, streamPages: false })
      keep.current = true
      r.ondataavailable = (data: Uint8Array) => {
        if (!keep.current) return
        const blob = new Blob([data as unknown as BlobPart], { type: 'audio/ogg' })
        if (blob.size === 0) { onError('Nothing was recorded. Try again.'); return }
        onRecorded(new File([blob], VOICE_NOTE_NAME, { type: 'audio/ogg' }))
      }
      try {
        await r.start()
      } catch {
        onError('Recording could not start. Try again.')
        return
      }
      // The screen closed while the microphone was opening: shut it again.
      if (!alive.current) { keep.current = false; try { r.stop() } catch { /* already stopped */ } return }
      rec.current = r
      setSeconds(0)
      setRecording(true)
    } finally {
      busy.current = false
      if (alive.current) setStarting(false)
    }
  }, [onError, onRecorded])

  const stop = useCallback((keepIt: boolean) => {
    // Stopping is what makes the encoder hand over the finished file, so a
    // discard has to be flagged before it.
    keep.current = keepIt
    try { rec.current?.stop() } catch { /* already stopped */ }
    rec.current = null
    setRecording(false)
  }, [])

  return { recording, starting, seconds, start, stop, warm }
}

/** The button that starts a recording. `compact` is the icon-only form. */
export function VoiceButton({ voice, disabled, compact }: { voice: VoiceNote; disabled?: boolean; compact?: boolean }) {
  const off = !!disabled || voice.starting || voice.recording
  const icon = voice.starting ? <Loader2 size={compact ? 17 : 14} className="animate-spin" aria-hidden /> : <Mic size={compact ? 17 : 14} aria-hidden />
  const title = voice.starting ? 'Opening the microphone…' : 'Record a voice note'
  if (compact) {
    return (
      <button type="button" onClick={() => void voice.start()} onPointerEnter={voice.warm} onFocus={voice.warm} disabled={off} title={title} aria-label="Record a voice note"
        className="w-9 h-9 rounded-md flex items-center justify-center text-[#68737d] hover:bg-[#f8f9f9] disabled:opacity-40 outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40">{icon}</button>
    )
  }
  return (
    <button type="button" onClick={() => void voice.start()} onPointerEnter={voice.warm} onFocus={voice.warm} disabled={off} title={title} className={BTN_PLAIN}>
      {icon}{voice.starting ? 'Opening microphone…' : 'Voice note'}
    </button>
  )
}

/** Shown while the microphone is live: the running time, and the two ways out. */
export function VoiceBar({ voice }: { voice: VoiceNote }) {
  if (!voice.recording) return null
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-[#cc3340] bg-[#fff0f1] px-3 py-2">
      <span className="h-2.5 w-2.5 rounded-full bg-[#cc3340] animate-pulse" aria-hidden />
      <span className="text-[13px] font-medium text-[#2f3941] tabular-nums">Recording · {clock(voice.seconds)}</span>
      <span className="text-[12px] text-[#68737d]">Speak now. Stop to attach it to your message.</span>
      <span className="ml-auto flex items-center gap-2">
        <button type="button" onClick={() => voice.stop(false)} className={BTN_PLAIN}><Trash2 size={14} aria-hidden />Discard</button>
        <button type="button" onClick={() => voice.stop(true)} className={BTN_DANGER}><Square size={13} aria-hidden />Stop and attach</button>
      </span>
    </div>
  )
}
