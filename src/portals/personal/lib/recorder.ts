import { useEffect, useRef, useState } from 'react'

const MAX_SECONDS = 180

export function useRecorder(done: (blob: Blob, seconds: number) => void) {
  const [seconds, setSeconds] = useState<number | null>(null)
  const opening = useRef<symbol | null>(null)
  const active = useRef<{
    recorder: MediaRecorder
    keep: boolean
    started: number
    timer: number
  } | null>(null)

  function finish(keep: boolean) {
    // قد يصل إذن الميكروفون بعد الخروج أو مغادرة المحادثة.
    opening.current = null
    const current = active.current
    if (!current || current.recorder.state === 'inactive') return
    current.keep = keep
    current.recorder.stop()
  }

  const busy = () => !!(active.current || opening.current)
  async function start(stillHere: () => boolean) {
    if (busy()) return
    const ticket = Symbol()
    opening.current = ticket
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (opening.current !== ticket || !stillHere()) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      begin(stream)
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop())
      if (opening.current === ticket) throw error
    } finally {
      if (opening.current === ticket) opening.current = null
    }
  }

  function begin(stream: MediaStream) {
    const recorder = new MediaRecorder(stream)
    const chunks: Blob[] = []
    const state = { recorder, keep: false, started: Date.now(), timer: 0 }
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    recorder.onstop = () => {
      stream.getTracks().forEach((track) => track.stop())
      clearInterval(state.timer)
      active.current = null
      setSeconds(null)
      if (state.keep && chunks.length)
        done(
          new Blob(chunks, { type: recorder.mimeType }),
          Math.round((Date.now() - state.started) / 1000),
        )
    }
    recorder.start()
    state.timer = window.setInterval(() => {
      const elapsed = Math.round((Date.now() - state.started) / 1000)
      setSeconds(elapsed)
      if (elapsed >= MAX_SECONDS) finish(true)
    }, 500)
    active.current = state
    setSeconds(0)
  }

  // مغادرة الشاشة توقف الميكروفون وتحفظ ما سُجّل.
  useEffect(() => () => finish(true), [])

  return { seconds, busy, start, finish }
}
