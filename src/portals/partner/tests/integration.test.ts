import test from 'node:test'
import assert from 'node:assert/strict'
import { start } from '../../../../server/wa/accounts'
import type { Environment } from '../../../../server/wa/worker'
import {
  CITY_WORDS,
  NAME_WORDS,
  SERVICE_WORDS,
  ROUTES,
  PartnerError,
  normalizePhone,
  validEmail,
  validShortField,
} from '../../../../shared/contracts/partner'
import { httpGateway } from '../data/http'
import { makeRequest } from '../data/simulator/seed'

// Real code from the deployed verification endpoint, with its storage stubbed.
const env = {
  WABA_ID: 'w',
  PHONE_ID: 'p',
  CHATS: {
    idFromName: (v: string) => v,
    get: () => ({ fetch: async () => Response.json('a'.repeat(32)) }),
  },
} as unknown as Environment

test('the portal’s registration checks agree with the existing WhatsApp endpoint', async () => {
  const base = {
    name: 'ورشة النور',
    city: 'الرياض',
    service: 'صيانة مكيفات',
    email: 'x@example.com',
    phone: '0501234567',
  }
  const cases: Partial<typeof base>[] = [
    {},
    { phone: '+966 50 123 4567' },
    { phone: '٠٥٠١٢٣٤٥٦٧' },
    { phone: '00966501234567' },
    { phone: '123' },
    { phone: '966530999475' },
    { email: 'bad@' },
    { email: 'a@b.co' },
    { name: 'x' },
    { name: 'محل 24' },
    { city: 'واحد اثنين ثلاثة اربعة' },
    { service: 'غسيل وكي الملابس الجاهزة' },
    { service: 'واحد اثنين ثلاثة اربعة خمسة' },
    { name: 'ا'.repeat(33) },
  ]
  for (const change of cases) {
    const input = { ...base, ...change }
    const mine =
      validShortField(input.name, NAME_WORDS) &&
      validShortField(input.city, CITY_WORDS) &&
      validShortField(input.service, SERVICE_WORDS) &&
      validEmail(input.email) &&
      normalizePhone(input.phone) !== null
    const form = new URLSearchParams({ ...input, mode: 'join', save: 'yes' })
    const theirs = (await start(env, form, 'https://tawallaha.com', '1.1.1.1')).status === 200
    assert.equal(mine, theirs, JSON.stringify(change))
  }
})

test('the live client sends the idempotency key and refuses responses outside the contract', async () => {
  const view = makeRequest('biz_a', 'ac', 1, 'offered', Date.now()).view
  const seen: { url: string; init: RequestInit }[] = []
  let reply: () => Response = () => Response.json(view)
  const gateway = httpGateway('https://api.test', async (url, init) => {
    seen.push({ url: String(url), init: init! })
    return reply()
  })
  await gateway.command(view.id, { type: 'view' }, 'key-1')
  assert.equal(seen[0].url, 'https://api.test' + ROUTES.command[1].replace(':id', view.id))
  assert.equal((seen[0].init.headers as Record<string, string>)['Idempotency-Key'], 'key-1')
  assert.equal(seen[0].init.credentials, 'include')

  reply = () => Response.json({ ...view, customerPhone: '966500000000' })
  await assert.rejects(
    gateway.get(view.id),
    (e) => e instanceof PartnerError && e.message === 'bad_response',
  )
  for (const [status, expected] of [
    [401, 'unauthorized'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [410, 'expired'],
    [500, 'network'],
  ] as const) {
    reply = () => Response.json({}, { status })
    await assert.rejects(gateway.get(view.id), (e) => e instanceof PartnerError && e.code === expected)
  }
  reply = () => Response.json({}, { status: 401 })
  assert.equal(await gateway.session(), null)
  reply = () => {
    throw Error('offline')
  }
  await assert.rejects(gateway.get(view.id), (e) => e instanceof PartnerError && e.code === 'network')
})
