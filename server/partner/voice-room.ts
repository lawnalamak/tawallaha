/** Only the single portal object owns these leases. No audio, SDP or ICE is written to storage. */
type Peer = { seat: string; expires: number }
type Line = {
  id: string; operator: string; offer: string; answer?: string; expires: number
  agentSeen: number; peerSeen: number; joined?: number
}
type Event = Record<string, unknown>
const lease = 32_000
const missing = () => ({ state: 'ended' })
const unavailable = () => ({ state: 'unavailable' })

function audio(s: unknown): s is string {
  return typeof s === 'string' && s.length < 12000 && s.startsWith('v=0\r\n') &&
    /^a=fingerprint:sha-256 /m.test(s) && /^a=ice-ufrag:/m.test(s) &&
    /^m=audio [0-9]+ UDP\/TLS\/RTP\/SAVPF /m.test(s) && s.match(/^m=/gm)?.length === 1
}

export class VoiceRoom {
  private peers = new Map<string, Peer>()
  private lines = new Map<string, Line>()
  private cool = new Map<string, number>()

  constructor(private now = Date.now) {}

  private sweep(at: number) {
    for (const [id, peer] of this.peers) if (peer.expires <= at) this.peers.delete(id)
    for (const [id, call] of this.lines)
      if (!this.peers.has(id) || call.expires <= at || Math.min(call.agentSeen, call.peerSeen) + lease <= at)
        this.lines.delete(id)
    for (const [id, until] of this.cool) if (until <= at) this.cool.delete(id)
  }

  partner(id: string, seat: string, input: Event) {
    const at = this.now()
    this.sweep(at)
    const peer = this.peers.get(id)
    const line = this.lines.get(id)
    if (peer && peer.seat !== seat) return { state: 'busy' }
    if (input.action === 'ready') {
      this.peers.set(id, { seat, expires: at + lease })
      return { state: 'ready' }
    }
    if (!peer) return missing()
    if (input.action === 'leave') {
      this.peers.delete(id)
      this.lines.delete(id)
      return missing()
    }
    peer.expires = at + lease
    if (!line) return input.action === 'listen' ? { state: 'ready' } : missing()
    if (input.action === 'listen') return { state: 'ring', id: line.id }
    if (line.id !== input.id) return missing()
    line.peerSeen = at
    if (input.action === 'end') {
      this.lines.delete(id)
      return missing()
    }
    if (input.action === 'accept' && !line.answer) return { state: 'offer', sdp: line.offer }
    if (input.action === 'answer' && !line.answer && audio(input.sdp)) {
      line.answer = input.sdp
      line.expires = at + 30 * 60_000
      line.offer = ''
      return { state: 'connecting' }
    }
    if (input.action === 'poll' && line.answer) return { state: line.joined ? 'connected' : 'connecting' }
    return missing()
  }

  operator(operator: string, input: Event) {
    const at = this.now()
    this.sweep(at)
    if (input.action === 'presence')
      return { state: 'online', ready: [...this.peers.keys()].filter(k => !this.lines.has(k) && !this.cool.has(k)) }
    const partner = input.partner
    if (typeof partner !== 'string' || !this.peers.has(partner)) return unavailable()
    const call = this.lines.get(partner)
    if (input.action === 'dial') {
      if (call || this.cool.has(partner) || !audio(input.sdp) ||
          [...this.lines.values()].some(l => l.operator === operator)) return unavailable()
      const id = crypto.randomUUID()
      this.lines.set(partner, { id, operator, offer: input.sdp, expires: at + 45_000, agentSeen: at, peerSeen: at })
      this.cool.set(partner, at + 60_000)
      return { state: 'ring', id }
    }
    if (!call || call.id !== input.id || call.operator !== operator) return missing()
    call.agentSeen = at
    if (input.action === 'end') {
      this.lines.delete(partner)
      return missing()
    }
    if (input.action === 'connected' && call.answer && !call.joined) {
      call.joined = at
      call.answer = 'joined'
      return { state: 'connected', first: true }
    }
    if (input.action === 'poll' || input.action === 'connected')
      return call.joined ? { state: 'connected' } : call.answer ? { state: 'answer', sdp: call.answer } : { state: 'ring' }
    return missing()
  }
}
