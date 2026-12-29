import { useEffect, useRef, useState } from 'react'

export type VoiceReply = { state: string; id?: string; sdp?: string; ready?: string[] }
type Input = { action: string; id?: string; sdp?: string }
type Signaling = (input: Input) => Promise<VoiceReply>
type Phase = 'offline' | 'ready' | 'ring' | 'microphone' | 'calling' | 'connecting' | 'connected' | 'ended' | 'error' | 'permission'
type Line = { close: () => void; accept: () => void; mute: () => void; play: () => void }

// One peer per explicit action. Never capture on an incoming ring. Discard media on unmount,
// navigation, a lost lease, or a late microphone permission response after cancellation.
export function useVoice() {
  const [phase, setPhase] = useState<Phase>('offline')
  const [muted, setMuted] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const ref = useRef<Line | null>(null)
  useEffect(() => {
    const stop = () => ref.current?.close()
    window.addEventListener('pagehide', stop)
    return () => { window.removeEventListener('pagehide', stop); stop() }
  }, [])
  function open(signal: Signaling, caller: boolean) {
    if (ref.current) return
    let closed = false, accepted = false, assigned = false, joined = false
    let id: string | undefined, media: MediaStream | undefined, peer: RTCPeerConnection | undefined
    let poll = 0, deadline = 0, disconnect = 0
    const output = new Audio()
    const play = () => { void output.play().then(() => { if (!closed) setBlocked(false) }, () => { if (!closed) setBlocked(true) }) }
    const close = (next: Phase = 'offline') => {
      if (closed) return
      closed = true
      window.clearTimeout(poll)
      window.clearTimeout(deadline)
      window.clearTimeout(disconnect)
      media?.getTracks().forEach(t => t.stop())
      peer?.close()
      output.pause()
      output.srcObject = null
      if (id || !caller) void signal({ action: caller ? 'end' : 'leave', id }).catch(() => {})
      ref.current = null
      setMuted(false)
      setBlocked(false)
      setPhase(next)
    }
    const fail = (err: unknown) => close(err instanceof Error && err.name === 'NotAllowedError' ? 'permission' : 'error')
    async function connect() {
      setPhase('microphone')
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      if (closed) { stream.getTracks().forEach(t => t.stop()); return }
      media = stream
      const pc = peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] })
      for (const track of stream.getAudioTracks()) pc.addTrack(track, stream)
      pc.ontrack = e => {
        if (closed || e.track.kind !== 'audio') return
        output.srcObject = new MediaStream([e.track])
        play()
      }
      pc.onconnectionstatechange = () => {
        if (closed) return
        if (pc.connectionState === 'connected') {
          window.clearTimeout(deadline)
          window.clearTimeout(disconnect)
          setPhase('connected')
          if (caller && !joined) {
            joined = true
            void signal({ action: 'connected', id }).then(r => { if (r.state !== 'connected') close('ended') }, fail)
          }
        } else if (pc.connectionState === 'failed') close('error')
        else if (pc.connectionState === 'disconnected') {
          window.clearTimeout(disconnect)
          disconnect = window.setTimeout(() => close('ended'), 8000)
        }
      }
      if (!caller) {
        const reply = await signal({ action: 'accept', id })
        if (closed || reply.state !== 'offer' || !reply.sdp) return close('ended')
        await pc.setRemoteDescription({ type: 'offer', sdp: reply.sdp })
      }
      await pc.setLocalDescription(caller ? await pc.createOffer() : await pc.createAnswer())
      if (pc.iceGatheringState !== 'complete') await new Promise<void>(resolve => {
        const timer = window.setTimeout(resolve, 3800)
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === 'complete') { window.clearTimeout(timer); resolve() }
        }
      })
      if (closed) return
      const r = await signal({ action: caller ? 'dial' : 'answer', id, sdp: pc.localDescription?.sdp })
      if (closed) {
        if (caller && r.id) void signal({ action: 'end', id: r.id }).catch(() => {})
        return
      }
      if (caller && r.state === 'ring' && r.id) { id = r.id; setPhase('calling') }
      else if (!caller && r.state === 'connecting') setPhase('connecting')
      else return close('ended')
      if (pc.connectionState !== 'connected') deadline = window.setTimeout(() => close('error'), caller ? 58000 : 19000)
      void tick()
    }
    async function tick() {
      if (closed) return
      const listening = !caller && !accepted
      try {
        const r = await signal({ action: caller || accepted ? 'poll' : 'listen', id })
        if (closed || (listening && accepted)) return
        if (r.state === 'ring' && !caller && r.id) { id = r.id; setPhase('ring') }
        else if (r.state === 'ready') { if (id) return close('ended'); setPhase('ready') }
        else if (r.state === 'answer' && caller && !assigned && r.sdp && peer) {
          assigned = true
          setPhase('connecting')
          await peer.setRemoteDescription({ type: 'answer', sdp: r.sdp })
        } else if (!['answer','ring','connecting','connected'].includes(r.state)) return close('ended')
        if (!closed) poll = window.setTimeout(tick, !id ? 3400 : r.state === 'connected' ? 2800 : 1400)
      } catch (e) { fail(e) }
    }
    ref.current = {
      close: () => close(), play,
      mute: () => { for (const t of media?.getAudioTracks() ?? []) { t.enabled = !t.enabled; setMuted(!t.enabled) } },
      accept: () => {
        if (caller || !id || accepted) return
        accepted = true
        window.clearTimeout(poll)
        void connect().catch(fail)
      },
    }
    if (caller) void connect().catch(fail)
    else {
      setPhase('connecting')
      void signal({ action: 'ready' }).then(r => {
        if (closed) return
        if (r.state !== 'ready') return close('error')
        setPhase('ready')
        void tick()
      }, fail)
    }
  }
  return { open, phase, muted, blocked, active: !!ref.current, stop: () => ref.current?.close(),
    answer: () => ref.current?.accept(), mute: () => ref.current?.mute(), play: () => ref.current?.play() }
}

export function VoiceStatus({ line, ar }: { line: ReturnType<typeof useVoice>; ar: boolean }) {
  const label = (a: string, en: string) => ar ? a : en
  const text: Record<Phase,string> = {
    offline: '', ready: label('استقبال المكالمات متاح في هذه الصفحة','Available on this page'),
    ring: label('مكالمة واردة من إدارة تولاها','Incoming call from Tawallaha'),
    microphone: label('اسمح بالميكروفون للمتابعة','Allow microphone access'),
    calling: label('بانتظار رد الشريك…','Waiting for the partner…'),
    connecting: label('جارٍ الاتصال…','Connecting…'), connected: label('المكالمة جارية','Connected'),
    ended: label('انتهى الاتصال أو لم يُجب الطرف الآخر','Call ended or not answered'),
    permission: label('الميكروفون محظور. اسمح له ثم حاول مجددًا.','Allow microphone access and try again.'),
    error: label('تعذّر الاتصال. تحقق من الشبكة والميكروفون وحاول مجددًا.','Check your network and microphone, then retry.'),
  }
  // A live region without the status role: it is empty on most pages, and the page's status is the toast.
  return <div className="row" style={{ flexWrap:'wrap', gap:8 }} aria-live="polite" aria-atomic="true">
    <strong>{text[line.phase]}</strong>
    {line.phase === 'ring' && <button className="btn primary compact" onClick={line.answer}>{label('رد','Answer')}</button>}
    {line.phase === 'connected' && <button className="btn compact" onClick={line.mute}>{line.muted ? label('فتح الميكروفون','Unmute') : label('كتم','Mute')}</button>}
    {line.blocked && <button className="btn compact" onClick={line.play}>{label('تشغيل الصوت','Play audio')}</button>}
    {line.active && <button className="btn compact" onClick={line.stop}>{line.phase === 'ready' ? label('إيقاف الاستقبال','Go offline') : line.phase === 'ring' ? label('رفض','Decline') : label('إنهاء','End')}</button>}
  </div>
}
