// Isolated transfer rehearsal. Never acknowledge a production delivery or process a timer.
import { PilotChat as Chat } from './worker.js'

function unavailable() {
  return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } })
}

export class PilotChat extends Chat {
  override async fetch() {
    return unavailable()
  }

  override async alarm(): Promise<void> {
    throw new Error('Staging cannot run production jobs')
  }
}

export default {
  async fetch(request: Request) {
    if (request.method === 'GET' && new URL(request.url).pathname === '/health') {
      return Response.json({ mode: 'isolated', acceptingTraffic: false })
    }
    return unavailable()
  },
}
