import { useEffect, useRef, useState } from 'react'

const MAX_SECONDS = 180

export function useRecorder(done: (blob: Blob, seconds: number) => void) {
  const [seconds, setSeconds] = useState<number | null>(null)
  const active = useRef<{
    recorder: MediaRecorder
    keep: boolean
    started: number
    timer: number
  } | null>(null)

  function finish(keep: boolean) {
    const current = active.current
    if (!current) return
    current.keep = keep
    if (current.recorder.state !== 'inactive') current.recorder.stop()
  }

  async function start() {
    if (active.current) return
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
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
    state.timer = window.setInterval(() => {
      const elapsed = Math.round((Date.now() - state.started) / 1000)
      setSeconds(elapsed)
      if (elapsed >= MAX_SECONDS) finish(true)
    }, 500)
    active.current = state
    recorder.start()
    setSeconds(0)
  }

  // مغادرة الشاشة توقف الميكروفون وتحفظ ما سُجّل.
  useEffect(() => () => finish(true), [])

  return { seconds, start, finish }
}
