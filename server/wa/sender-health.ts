import type { Environment } from './worker.js'

// A signed readiness probe can report an account-wide problem to operators. No customer
// data goes to Graph, and the result never leaves the worker log or gates a sign-in.
type Issue = { error_code?: unknown; code?: unknown }
type Health = { can_send_message?: unknown; entities?: { errors?: Issue[] }[] }

export function summarizeHealth(health?: Health) {
  const flags = health?.entities
  if (Array.isArray(flags) && flags.some(e =>
    Array.isArray(e?.errors) && e.errors.some(issue =>
      String(issue?.error_code ?? issue?.code) === '131042'))) return 'payment'
  switch (health?.can_send_message) {
    case 'AVAILABLE': return 'available'
    case 'BLOCKED': return 'blocked'
    case 'LIMITED': return 'limited'
    default: return 'unknown'
  }
}

let nextCheck = 0
let lastResult: ReturnType<typeof summarizeHealth> | 'unavailable' = 'unknown'
export async function senderHealth(env: Environment) {
  await reportSenderHealth(env)
  return lastResult
}
export async function reportSenderHealth(env: Environment) {
  const now = Date.now()
  if (now < nextCheck) return
  nextCheck = now + 15 * 60_000
  try {
    const url = 'https://graph.facebook.com/' + env.GRAPH_VERSION + '/' + env.WABA_ID
    const res = await fetch(url + '?fields=health_status', {
      method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(3000),
      headers: { Authorization: 'Bearer ' + env.WA_ACCESS_TOKEN },
    })
    if (!res.ok) {
      lastResult = 'unavailable'
      console.info('wa_sender_health unavailable')
      return
    }
    const data = await res.json() as { health_status?: Health }
    lastResult = summarizeHealth(data?.health_status)
    console.info('wa_sender_health ' + lastResult)
  } catch {
    lastResult = 'unknown'
    console.info('wa_sender_health unknown')
  }
}
