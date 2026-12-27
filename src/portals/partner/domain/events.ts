import type { RequestEvent } from '../../../../shared/contracts/partner'

export const iso = (ms: number) => new Date(ms).toISOString()

let counter = 0
export const nextId = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}_${(counter++).toString(36)}`

export function event(
  type: RequestEvent['type'],
  at: number,
  by: RequestEvent['by'] = 'partner',
  text = '',
): RequestEvent {
  return { id: nextId('ev'), type, at: iso(at), by, text: text.slice(0, 600) }
}
