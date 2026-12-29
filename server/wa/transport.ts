// Verify the exact bytes received from Meta, before parsing or normalizing JSON.
export async function verifySignature(
  body: ArrayBuffer,
  header: string | null,
  secret: string,
): Promise<boolean> {
  if (!secret?.trim() || !header || !/^sha256=[0-9a-fA-F]{64}$/.test(header)) return false
  const signature = new Uint8Array(32)
  for (let i = 0; i < signature.length; i++) {
    signature[i] = Number.parseInt(header.slice(7 + 2 * i, 9 + 2 * i), 16)
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  return crypto.subtle.verify('HMAC', key, signature, body)
}

export type Incoming = {
  id: string
  from: string
  timestamp: number
  text: string
  type: string
  mediaId?: string
  forwarded?: boolean
  contactName?: string
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const phone = /^[1-9]\d{6,14}$/
const metaId = /^\d{1,32}$/
const messageId = /^[!-~]{1,512}$/

function parseMessage(value: unknown): Incoming | undefined {
  if (!record(value)) return
  const { from, id, type, timestamp } = value
  if (
    typeof from !== 'string' ||
    !phone.test(from) ||
    typeof id !== 'string' ||
    !messageId.test(id) ||
    typeof type !== 'string' ||
    !type ||
    type === 'system' ||
    (typeof timestamp !== 'string' && typeof timestamp !== 'number') ||
    !/^[1-9]\d{0,9}$/.test(String(timestamp))
  )
    return

  // Carry only the forwarding flag, never the original sender, message ID or quoted payload.
  const forwarded = record(value.context) &&
    (value.context.forwarded === true || value.context.frequently_forwarded === true)
  const base = { from, id, timestamp: Number(timestamp), ...(forwarded ? { forwarded: true } : {}) }
  if (type === 'text') {
    if (!record(value.text)) return
    const text = value.text.body
    if (typeof text !== 'string' || !text.trim() || text.length > 8192) return
    return { ...base, type, text }
  }
  if (type === 'audio' || type === 'image' || type === 'document') {
    const media = value[type]
    if (!record(media) || typeof media.id !== 'string' || !metaId.test(media.id)) return
    const text = typeof media.caption === 'string' ? media.caption.slice(0, 4096) : ''
    return { ...base, type, text, mediaId: media.id }
  }
  return { ...base, type: 'unsupported', text: '' }
}

// A webhook batch can contain events for multiple accounts and numbers. Never use
// a quoted message, contact card or delivery status as the sender of a request.
function* events(payload: unknown, phoneId: string, wabaId: string) {
  if (
    !phoneId ||
    !wabaId ||
    !record(payload) ||
    payload.object !== 'whatsapp_business_account' ||
    !Array.isArray(payload.entry)
  )
    return
  for (const entry of payload.entry) {
    if (!record(entry) || entry.id !== wabaId || !Array.isArray(entry.changes)) continue
    for (const change of entry.changes) {
      if (!record(change) || change.field !== 'messages') continue
      const value = change.value
      if (
        !record(value) ||
        (value.messaging_product !== undefined && value.messaging_product !== 'whatsapp') ||
        !record(value.metadata) ||
        value.metadata.phone_number_id !== phoneId
      )
        continue
      yield value
    }
  }
}

export function* deliveryEvents(payload: unknown, phoneId: string, wabaId: string) {
  for (const event of events(payload, phoneId, wabaId)) {
    if (!Array.isArray(event.statuses)) continue
    for (const status of event.statuses) {
      if (!record(status)) continue
      if (status.status === 'failed') {
        const first = Array.isArray(status.errors) ? status.errors[0] : undefined
        yield 'wa_delivery_failed ' + numeric(record(first) ? first.code : undefined)
      } else if (status.status === 'delivered' || status.status === 'sent' || status.status === 'read') {
        yield 'wa_delivery_' + status.status
      }
    }
  }
}

export function* receipts(payload: unknown, phoneId: string, wabaId: string) {
  for (const event of events(payload, phoneId, wabaId)) {
    if (!Array.isArray(event.statuses)) continue
    for (const raw of event.statuses) {
      if (!record(raw)) continue
      const { recipient_id: to, id, status } = raw
      if (typeof to !== 'string' || !phone.test(to) || typeof id !== 'string' || !messageId.test(id))
        continue
      if (status === 'read' || status === 'delivered' || status === 'failed' || status === 'sent')
        yield {
          to, id, status: status as import('./delivery.js').Receipt,
          ...(status === 'failed' && Array.isArray(raw.errors) &&
            raw.errors.some(e => record(e) && String(e.code) === '131042')
            ? { serviceFailure: true } : {}),
        }
    }
  }
}

export function incoming(payload: unknown, phoneId: string, wabaId: string): Incoming[] {
  const result: Incoming[] = []
  const seen = new Set<string>()
  for (const value of events(payload, phoneId, wabaId)) {
    if (!Array.isArray(value.messages)) continue
    for (const raw of value.messages) {
      const msg = parseMessage(raw)
      if (!msg || seen.has(msg.id)) continue
      if (Array.isArray(value.contacts)) {
        const contact = value.contacts.find(c => record(c) && c.wa_id === msg.from)
        const name = record(contact) && record(contact.profile) ? contact.profile.name : undefined
        if (typeof name === 'string' && /^[\p{L}\p{M} .'-]{2,60}$/u.test(name)) msg.contactName = name.trim()
      }
      seen.add(msg.id)
      result.push(msg)
    }
  }
  return result
}

const numeric = (v: unknown) =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v < 10000000 ? v : 0

// Never retain Graph messages. They can include phone numbers or internal asset IDs.
export class WhatsAppRejection extends Error {
  constructor(
    readonly status: number,
    readonly code: number,
    readonly subcode: number,
    readonly messagingAccountDenied = false,
  ) {
    super('WhatsApp send rejected')
  }
}

type Sender = { phoneId: string; token: string; version: string }
const invalid = () => new Error('Invalid WhatsApp send parameters')

export async function sendText(
  cfg: Sender,
  to: string,
  text: string,
  request: typeof fetch = fetch,
): Promise<string> {
  if (!text.trim() || text.length > 4096) throw invalid()
  return post(cfg, to, { type: 'text', text: { preview_url: false, body: text } }, request)
}

/**
 * A sign-in code in an approved Authentication template. Meta takes the code twice: for the body and
 * for its copy-code button.
 */
export async function sendCode(
  cfg: Sender,
  to: string,
  template: { name: string; language: string },
  code: string,
  request: typeof fetch = fetch,
): Promise<string> {
  if (!/^\d{6}$/.test(code)) throw invalid()
  const parameters = [{ type: 'text', text: code }]
  return post(
    cfg,
    to,
    {
      type: 'template',
      template: {
        name: template.name,
        language: { code: template.language },
        components: [
          { type: 'body', parameters },
          { type: 'button', sub_type: 'url', index: '0', parameters },
        ],
      },
    },
    request,
  )
}

async function post(cfg: Sender, to: string, content: object, request: typeof fetch): Promise<string> {
  if (
    !phone.test(to) ||
    !metaId.test(cfg.phoneId) ||
    !/^v\d{1,3}\.\d+$/.test(cfg.version) ||
    !cfg.token?.trim()
  )
    throw invalid()

  // A timeout may follow a successful submission. Do not automatically resend.
  let data: unknown
  try {
    const response = await request(`https://graph.facebook.com/${cfg.version}/${cfg.phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        ...content,
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null)
      const error = record(body) && record(body.error) ? body.error : {}
      throw new WhatsAppRejection(
        response.status,
        numeric(error.code),
        numeric(error.error_subcode),
        error.code === 10 &&
          typeof error.message === 'string' &&
          error.message.includes('Viewer cannot access the provided Paid Message Account'),
      )
    }
    data = await response.json()
  } catch (error) {
    if (error instanceof WhatsAppRejection) throw error
    // Do not propagate Graph response bodies or fetch errors that may include PII or credentials.
    throw new Error('WhatsApp send failed')
  }
  const message = record(data) && Array.isArray(data.messages) && data.messages[0]
  if (!record(message) || typeof message.id !== 'string' || !messageId.test(message.id))
    throw new Error('WhatsApp acknowledgement missing')
  return message.id
}
