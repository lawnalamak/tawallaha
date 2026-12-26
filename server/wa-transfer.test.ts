import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linkPath, rehearse, type Snapshot } from '../ops/rehearse.js'
import { PilotChat, type Environment } from './wa/worker.js'
import { queue } from './wa/delivery.js'

const [owner, shop, customer, partner] = ['a', 'b', 'c', 'd'].map((s) => s.repeat(64))
const mapping = new Map([
  [owner, customer],
  [shop, partner],
])
const ticket = '1'.repeat(32),
  token = '2'.repeat(32),
  session = '3'.repeat(32)
const now = Date.now(),
  expires = now + 600000
function sample(): Snapshot {
  const active = { key: 'example', name: 'Example', city: 'City', service: 'Service', expires }
  const base = { seen: [{ id: 'message', at: now }], pending: [], expires, history: [] }
  return {
    rooms: [
      {
        id: owner,
        thread: {
          ...base,
          reminders: [{ due: now + 500, id: 1, note: 'note', language: 'ar' }],
          collection: {
            token,
            expires,
            summary: 'sample',
            language: 'ar',
            invites: [
              { id: ticket, key: active.key, name: active.name, provider: shop, state: 'accepted' },
            ],
            matches: { list: [{ ...active, id: shop }], until: expires },
            offers: [
              {
                nonce: ticket,
                price: 100,
                kind: 'total',
                currency: 'SAR',
                name: active.name,
                slot: 'today',
                guestId: shop,
              },
            ],
            appointment: { stage: 'review', ticket, code: 'code' },
          },
        },
      },
      {
        id: shop,
        account: { ...active, email: 'test@example.invalid' },
        thread: {
          ...structuredClone(base),
          guest: { owner, until: expires, code: 'example', ticket },
          deliveries: [{ id: 'receipt', at: now, status: 'delivered', invite: { owner, ticket } }],
          profile: {
            active,
            session,
            until: expires,
            number: '12025550101',
            invitations: [{ owner, at: now, id: ticket }],
          },
        },
      },
    ],
    partners: [{ ...active, id: shop }],
    access: {
      entries: { code: { email: 'test@example.invalid', chat: shop, expires } },
      limits: { ip: { count: 1, until: now + 2000 } },
    },
  }
}
test('offline rehearsal rekeys both directions and preserves tickets, deadlines and accepted messages', async () => {
  const original = sample(),
    before = structuredClone(original)
  const { snapshot, alarms, accessAlarm, directoryAlarm } = rehearse(original, mapping, now)
  assert.deepEqual(original, before)
  const [c, p] = snapshot.rooms
  assert.equal(c.thread?.collection?.matches?.list[0].id, partner)
  assert.equal(c.thread?.collection?.offers[0].guestId, partner)
  assert.equal(c.thread?.collection?.invites?.[0].provider, partner)
  assert.equal(p.thread?.deliveries?.[0].invite?.owner, customer)
  assert.equal(p.thread?.guest?.owner, customer)
  assert.equal(p.thread?.profile?.invitations[0].owner, customer)
  assert.equal(snapshot.partners[0].id, partner)
  assert.equal(snapshot.access.entries.code.chat, partner)
  assert.equal(alarms.get(customer), now + 500)
  assert.equal(accessAlarm, now + 2000)
  assert.equal(directoryAlarm, expires)
  assert.deepEqual(
    rehearse(
      snapshot,
      new Map([
        [partner, shop],
        [customer, owner],
      ]),
      now,
    ).snapshot,
    before,
  )
  // Try real worker handlers against synthetic storage. No public route, writes or external calls.
  for (const [room, path, key] of [
    [c, 'q', token],
    [p, 'partner', session],
  ] as const) {
    const chat = new PilotChat(
      {
        id: room.id,
        storage: {
          async get<T>(k: string) {
            return (k === 'thread' ? room.thread : room.account) as T
          },
          async getAlarm() {
            return null
          },
          async setAlarm() {
            throw Error('alarm')
          },
          async put() {
            throw Error('write')
          },
          async deleteAll() {
            throw Error('delete')
          },
        },
      },
      {
        CHATS: { idFromName: (name: string) => name },
        PILOT: 'on',
        PARTNER_NETWORK: 'on',
        REPLY_MODE: 'assistant',
        TASKS_ORIGIN: 'https://example.invalid',
      } as Environment,
    )
    const open = (value: string) =>
      chat.fetch(new Request('https://example.invalid/' + path + '/' + room.id + '/' + value))
    assert.equal((await open(key)).status, 200)
    assert.equal((await open('0'.repeat(32))).status, 404)
  }
})
test('rehearsal keeps ready replies and inbound queue in order but blocks in-flight sends or missing rooms', () => {
  const input = sample(),
    t = input.rooms[0].thread!
  t.outgoing = queue('12025550101', 'test', now)
  t.outgoing.next = now + 150
  t.pending.push({
    from: '12025550101',
    id: 'queued',
    text: 'hello',
    type: 'text',
    timestamp: Math.floor(now / 1000),
  })
  const plan = rehearse(input, mapping, now)
  assert.equal(plan.alarms.get(customer), now + 150)
  assert.deepEqual(plan.snapshot.rooms[0].thread?.pending, t.pending)
  assert.deepEqual(plan.snapshot.rooms[0].thread?.outgoing, t.outgoing)
  assert.throws(
    () =>
      rehearse(
        input,
        new Map([
          [owner, partner],
          [shop, partner],
        ]),
        now,
      ),
    /Ambiguous/,
  )
  t.outgoing.phase = 'sending'
  assert.throws(() => rehearse(input, mapping, now), /In-flight/)
  delete t.outgoing
  t.collection!.invites![0].provider = 'f'.repeat(64)
  assert.throws(() => rehearse(input, mapping, now), /Unresolved/)
})
test('expired threads, access codes and directory are not restored, independent partner account survives', () => {
  const s = sample()
  s.rooms[1].account!.expires = expires + 100
  const result = rehearse(s, mapping, expires)
  assert.equal(result.snapshot.rooms[1].thread, undefined)
  assert.equal(result.alarms.get(partner), expires + 100)
  assert.equal(result.alarms.has(customer), false)
  assert.deepEqual(result.snapshot.access, { entries: {}, limits: {} })
  assert.equal(result.directoryAlarm, null)
  assert.equal(result.accessAlarm, null)
})

test('private routes preserve their scope and expire without forwarding unmatched paths', () => {
  const s = sample()
  const cal = '4'.repeat(32)
  s.rooms[0].thread!.calendars = [
    { token: cal, expires: now + 1000, note: 'test', start: now + 2000, frequency: 'DAILY' },
  ]
  const plan = rehearse(s, mapping, now)
  for (const [kind, oldId, id, secret] of [
    ['q', owner, customer, token],
    ['partner', shop, partner, session],
    ['bid', owner, customer, ticket],
    ['calendar', owner, customer, cal],
  ]) {
    const path = '/' + kind + '/' + oldId + '/' + secret
    assert.equal(linkPath(plan, path, now), '/' + kind + '/' + id + '/' + secret)
    assert.equal(linkPath(plan, path, expires), undefined)
    assert.equal(linkPath(plan, path + '?next=other', now), undefined)
    assert.equal(linkPath(plan, path.replace(oldId, oldId === owner ? shop : owner), now), undefined)
  }
  assert.equal(linkPath(plan, '/calendar/' + owner + '/' + cal, now + 1001), undefined)
  assert.equal(linkPath(plan, '/q/' + owner + '/' + ticket, now), undefined)
  assert.equal(linkPath(plan, '/webhook', now), undefined)
})
