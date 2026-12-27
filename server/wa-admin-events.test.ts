// TA-16: the producer of the admin console's summary index (docs/portals/admin/EVENTS.md on
// feature/admin-console). The real console reader is built from that branch and run inside workerd.
// Synthetic data only; nothing leaves the machine.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  bundle,
  CUSTOMER,
  hex,
  hour,
  offer,
  only,
  PROXY,
  seed,
  sleep,
  until,
  world,
  type World,
} from './wa-partner-harness'

const KEY = 'fixture-admin-id-key-0123456789abcdef'
const RELAY = 'admin-events/11/22'
const ADMIN_COMMIT = '6f59916'

const adminId = (prefix: 'rq_' | 'us_', identity: string) =>
  prefix +
  [
    ...createHmac('sha256', KEY)
      .update(prefix + identity)
      .digest()
      .subarray(0, 12),
  ]
    .map((b) => 'abcdefghijklmnop'[b >> 4] + 'abcdefghijklmnop'[b & 15])
    .join('')

/** The console's reader as that branch has it, or from this tree once the branches are merged. */
let built: Promise<string | undefined> | undefined
function reader() {
  return (built ??= (async () => {
    let root = resolve('.')
    let temporary: string | undefined
    if (!existsSync(join(root, 'src/portals/admin/server/directory-worker.ts'))) {
      temporary = mkdtempSync(join(tmpdir(), 'admin-'))
      try {
        execFileSync(
          'sh',
          [
            '-c',
            `git archive ${ADMIN_COMMIT} src/portals/admin/server shared/contracts/admin | tar -x -C "$0"`,
            temporary,
          ],
          { stdio: 'pipe' },
        )
      } catch {
        rmSync(temporary, { recursive: true, force: true })
        return undefined
      }
      root = temporary
    }
    try {
      return await bundle({
        entryPoints: [join(root, 'src/portals/admin/server/directory-worker.ts')],
        external: ['node:*', 'cloudflare:*'],
      })
    } finally {
      if (temporary) rmSync(temporary, { recursive: true, force: true })
    }
  })())
}

/** Stands between the producer and the real reader, so a test can see and break the delivery. */
const FLAKY = `let mode = 'ok'; const bodies = []; const replies = []
export default { async fetch(req, env) {
  if (new URL(req.url).hostname === 'control') {
    if (req.method === 'POST') { mode = await req.text(); return new Response() }
    return Response.json({ bodies, replies })
  }
  const body = await req.text()
  if (mode === 'down') return new Response(null, { status: 503 })
  if (mode === 'hang') { await new Promise((r) => setTimeout(r, 20000)); return new Response(null, { status: 503 }) }
  bodies.push(body)
  if (mode === 'refuse') return Response.json({ results: JSON.parse(body).events.map(() => 'rejected') })
  const r = await env.REAL.fetch(req.url, { method: 'POST', body })
  const text = await r.text()
  replies.push(text)
  return new Response(text, { status: r.status })
} }`
const VIEWER = `export default { fetch(req, env) { return env.READ.fetch(req) } }`

async function admin(
  t: TestContext,
  over: Record<string, string> = { ADMIN_ID_KEY: KEY },
  bound = true,
) {
  const script = await reader()
  if (!script) {
    t.skip('the admin console commit is not in this clone')
    return undefined
  }
  const worker = { modules: true, compatibilityDate: '2025-12-01' }
  const senders = { PILOT_SENDERS: CUSTOMER + ',966500000001,966500000002' }
  const w = await world(t, { ...senders, ...over }, PROXY, {
    services: bound ? { ADMIN_EVENTS: { name: 'flaky' } } : {},
    workers: [
      {
        ...worker,
        name: 'flaky',
        script: FLAKY,
        serviceBindings: { REAL: { name: 'reader', entrypoint: 'AdminEvents' } },
      },
      {
        ...worker,
        name: 'reader',
        script,
        compatibilityFlags: ['nodejs_compat'],
        durableObjects: { ADMIN_INDEX: { className: 'AdminIndex', useSQLite: true } },
      },
      {
        ...worker,
        name: 'viewer',
        script: VIEWER,
        serviceBindings: { READ: { name: 'reader', entrypoint: 'AdminRead' } },
      },
    ],
  })
  type Port = { fetch(url: string, init?: RequestInit): Promise<Response> }
  const flaky = (await w.mf.getWorker('flaky')) as unknown as Port
  const viewer = (await w.mf.getWorker('viewer')) as unknown as Port
  const rows = async (resource: 'requests' | 'users') => {
    const r = await viewer.fetch('https://admin-read/v1/' + resource + '/query', {
      method: 'POST',
      body: JSON.stringify({ filters: {}, order: 'created', dir: 'asc', limit: 50 }),
    })
    if (r.status === 501) return []
    assert.equal(r.status, 200)
    const page = (await r.json()) as { rows: any[]; partial?: boolean }
    assert.equal(page.partial, true, 'the producer never claims to be complete')
    return page.rows
  }
  const mode = async (value: 'ok' | 'down' | 'hang' | 'refuse') => {
    await flaky.fetch('https://control/', { method: 'POST', body: value })
  }
  const delivered = async () => {
    const log = (await (await flaky.fetch('https://control/')).json()) as {
      bodies: string[]
      replies: string[]
    }
    return {
      bodies: log.bodies,
      events: log.bodies.flatMap((b) => JSON.parse(b).events as any[]),
      outcomes: log.replies.flatMap((r) => JSON.parse(r).results as string[]),
    }
  }
  /** Nothing waiting in this chat or in the relay. */
  const drained = async (number = CUSTOMER) => {
    await w.settle(number)
    await until(async () => {
      const chat = await w.raw(w.room(number), 'admin')
      const relay = await w.raw(w.named(RELAY))
      return (
        !Object.keys(chat?.outbox ?? {}).length &&
        !Object.keys(relay).some((k) => k.startsWith('event/'))
      )
    }, 'admin events delivered')
  }
  const request = async () => {
    const all = await rows('requests')
    assert.equal(all.length, 1, JSON.stringify(all))
    return all[0]
  }
  return { w, rows, request, mode, delivered, drained }
}

const ask = 'اجمع عروض صيانة مكيف في الرياض'
const talk = async (w: World, texts: string[]) => {
  for (const text of texts) {
    await w.say(CUSTOMER, text)
    await w.settle(CUSTOMER)
  }
}

test('TA-16 without both the binding and the key nothing is kept and replies are unchanged', async (t) => {
  const script = ['مرحبا', ask, 'اعتمد الرابط', 'إلغاء الطلب']
  const full = await admin(t)
  if (!full) return
  await talk(full.w, script)
  assert.equal(full.w.texts(CUSTOMER).length, script.length)
  assert.ok((await full.delivered()).bodies.length)
  for (const [over, bound] of [
    [{}, true],
    [{ ADMIN_ID_KEY: KEY }, false],
    [{ ADMIN_ID_KEY: 'short' }, true],
  ] as const) {
    const off = (await admin(t, over, bound))!
    await talk(off.w, script)
    assert.equal(await off.w.raw(off.w.room(CUSTOMER), 'admin'), null)
    assert.deepEqual((await off.delivered()).bodies, [])
    assert.deepEqual(await off.w.raw(off.w.named(RELAY)), {})
    const plain = (texts: string[]) =>
      texts.map((s) => s.replace(/https:\/\/\S+/g, 'link').replace(/\d/g, '0'))
    assert.deepEqual(plain(off.w.texts(CUSTOMER)), plain(full.w.texts(CUSTOMER)))
  }
})

test('TA-16 a customer appears once, under the id the contract derives', async (t) => {
  const a = await admin(t)
  if (!a) return
  await talk(a.w, ['مرحبا', 'مرحبا'])
  await a.drained()
  const [user, ...others] = await a.rows('users')
  assert.equal(others.length, 0)
  assert.equal(user.id, adminId('us_', a.w.roomId(CUSTOMER)))
  assert.equal(user.language, 'ar')
  assert.ok(Math.abs(user.lastActiveAt - Date.now()) < 60000)
  assert.deepEqual(await a.rows('requests'), [])
})

test('TA-16 one request keeps one id from the preview to cancellation', async (t) => {
  const a = await admin(t)
  if (!a) return
  await talk(a.w, [ask])
  await a.drained()
  const first = await a.request()
  assert.match(first.id, /^rq_[a-p]{24}$/)
  assert.deepEqual(
    [first.status, first.language, first.userId],
    ['awaiting_approval', 'ar', adminId('us_', a.w.roomId(CUSTOMER))],
  )
  assert.ok(Math.abs(first.createdAt - Date.now()) < 60000)

  await talk(a.w, ['اعتمد الرابط'])
  await a.drained()
  const approved = await a.request()
  assert.deepEqual(
    [approved.id, approved.status, approved.createdAt],
    [first.id, 'awaiting_partner', first.createdAt],
  )

  await talk(a.w, ['إلغاء الطلب'])
  await a.drained()
  const cancelled = await a.request()
  assert.deepEqual(
    [cancelled.id, cancelled.status, cancelled.completedAt],
    [first.id, 'cancelled', undefined],
  )

  await talk(a.w, [ask])
  await a.drained()
  const two = await a.rows('requests')
  assert.equal(two.length, 2)
  assert.equal(new Set(two.map((r) => r.id)).size, 2)
})

test('TA-16 a partner portal offer reaches the index, with no name or price', async (t) => {
  const a = await admin(t)
  if (!a) return
  await seed(a.w)
  await talk(a.w, ['مرحبا'])
  await a.drained()
  assert.equal((await a.request()).status, 'awaiting_partner')
  const number = '966500000001'
  const request = await only(a.w, number)
  const r = await a.w.call('apply', offer(number, request.id, 'offer-1', request.expiresAt))
  assert.equal(r.status, 200, JSON.stringify(r.body))
  await a.w.settle(CUSTOMER)
  await a.drained()
  const row = await a.request()
  assert.deepEqual([row.status, row.offersCount], ['offers_received', 1])
})

test('TA-16 nothing from a conversation is in what is sent', async (t) => {
  const a = await admin(t)
  if (!a) return
  await seed(a.w)
  await talk(a.w, ['اسمي سعد ورقمي 0551234567 وأبي فني', 'إلغاء الطلب', ask, 'اعتمد الرابط'])
  await a.drained()
  const { bodies, events, outcomes } = await a.delivered()
  const all = bodies.join('\n')
  for (const secret of [
    'سعد',
    '0551234567',
    '966',
    'صيانة',
    'مكيف',
    'الرياض',
    'ميزانيتي',
    'ورشة',
    hex('d'),
    hex('a'),
    a.w.roomId(CUSTOMER),
    'need',
    'summary',
    'history',
  ])
    assert.ok(!all.includes(secret), secret)
  assert.ok(events.length)
  for (const event of events) assert.ok(['upsert'].includes(event.type), event.type)
  assert.ok(
    outcomes.every((o) => o === 'applied'),
    outcomes.join(),
  )
})

test('TA-16 a redelivered or repeated message adds no record, and versions only rise', async (t) => {
  const a = await admin(t)
  if (!a) return
  await talk(a.w, [ask, 'مرحبا', 'طلباتي', 'طلباتي'])
  await a.w.wake(CUSTOMER)
  await a.drained()
  await a.request()
  const { events, outcomes } = await a.delivered()
  const requests = events.filter((e) => e.resource === 'requests')
  assert.equal(requests.length, 1, 'an unchanged request is not sent again')
  const seen = new Map<string, number>()
  for (const e of events) {
    assert.ok(e.version > (seen.get(e.record.id) ?? 0), 'version rose')
    seen.set(e.record.id, e.version)
  }
  assert.ok(outcomes.every((o) => o === 'applied'))
})

test('TA-16 while the console is down replies go on, and each record arrives once afterwards', async (t) => {
  const a = await admin(t)
  if (!a) return
  await a.mode('down')
  await talk(a.w, ['مرحبا', ask, 'اعتمد الرابط'])
  assert.equal(a.w.texts(CUSTOMER).length, 3)
  await sleep(200)
  assert.deepEqual(await a.rows('requests'), [])
  await a.mode('ok')
  await a.w.named(RELAY).fetch('https://test.internal/wake', { method: 'POST' })
  await a.drained()
  assert.equal((await a.request()).status, 'awaiting_partner')
  assert.equal((await a.rows('users')).length, 1)
  assert.equal((await a.delivered()).events.length, 2, 'only the latest summary of each record')
})

test('TA-16 a console that never answers does not delay a reply', async (t) => {
  const a = await admin(t)
  if (!a) return
  await a.mode('hang')
  await talk(a.w, ['مرحبا'])
  const started = Date.now()
  await talk(a.w, [ask])
  assert.ok(Date.now() - started < 4000, 'reply took ' + (Date.now() - started))
  assert.equal(a.w.texts(CUSTOMER).length, 2)
})

test('TA-16 an event the console refuses is dropped, not sent forever', async (t) => {
  const a = await admin(t)
  if (!a) return
  await a.mode('refuse')
  await talk(a.w, ['مرحبا'])
  await a.drained()
  const before = (await a.delivered()).bodies.length
  assert.ok(before)
  await a.w.named(RELAY).fetch('https://test.internal/wake', { method: 'POST' })
  await sleep(300)
  assert.equal((await a.delivered()).bodies.length, before)
})

test('TA-16 a failing relay keeps the events in the chat until it answers', async (t) => {
  const a = await admin(t)
  if (!a) return
  const fail = (path: string) =>
    a.w.named(RELAY).fetch('https://test.internal/fail', { method: 'POST', body: path })
  await fail('/admin-events')
  await talk(a.w, ['مرحبا', ask])
  assert.equal(a.w.texts(CUSTOMER).length, 2)
  const held = await a.w.raw(a.w.room(CUSTOMER), 'admin')
  assert.equal(Object.keys(held.outbox).length, 2)
  await fail('')
  await a.w.wake(CUSTOMER)
  await a.drained()
  await a.request()
})

test('TA-16 when a chat expires its open request closes and nothing stays behind', async (t) => {
  const a = await admin(t)
  if (!a) return
  await talk(a.w, [ask, 'اعتمد الرابط'])
  await a.drained()
  const id = (await a.request()).id
  await a.w.edit(CUSTOMER, (s) => {
    s.expires = Date.now() - 1000
    s.collection.expires = Date.now() - 1000
  })
  await a.w.wake(CUSTOMER)
  await until(async () => (await a.rows('requests'))[0]?.status === 'cancelled', 'closed')
  assert.equal((await a.request()).id, id)
  await until(async () => !Object.keys(await a.w.raw(a.w.room(CUSTOMER))).length, 'room emptied')
})

test('TA-16 a partner chat is not counted as a customer', async (t) => {
  const a = await admin(t)
  if (!a) return
  await seed(a.w)
  await a.w.say('966500000001', 'مرحبا')
  await a.drained('966500000001')
  assert.equal(a.w.texts('966500000001').length, 1)
  assert.deepEqual(await a.rows('users'), [])
  // The same flow does count a customer.
  await talk(a.w, ['مرحبا'])
  await a.drained()
  assert.equal((await a.rows('users')).length, 1)
})

test('TA-16 the public door reaches neither the relay nor the index', async (t) => {
  const a = await admin(t)
  if (!a) return
  for (const path of ['/v1/events', '/admin-events', '/v1/requests/query']) {
    const r = await a.w.mf.dispatchFetch('https://pilot.example' + path, { method: 'POST', body: '{}' })
    assert.equal(r.status, 404, path)
  }
})

test('TA-16 an expired preview closes as cancelled; a booked appointment keeps its last state', async () => {
  const { advance } = await import('./wa/admin-events')
  const now = Date.now()
  const thread = (over: object) => ({ lastInbound: Math.floor(now / 1000), language: 'ar', ...over })
  const collection = (over: object = {}) => ({
    token: 't',
    expires: now + 6 * hour,
    language: 'ar',
    offers: [],
    ...over,
  })
  const sole = (state: any) => {
    const [entry, ...rest] = Object.values<any>(state.outbox).filter((e) => e.resource === 'requests')
    assert.equal(rest.length, 0)
    return entry?.record
  }
  const start = (slot: object) => advance(undefined, thread(slot) as never, now)!
  const sent = (state: any) => ({ ...state, outbox: {} })

  const preview = start({ proposal: { language: 'ar', until: now + 1000 } })
  assert.equal(sole(preview).status, 'awaiting_approval')
  assert.equal(sole(advance(sent(preview), thread({}) as never, now + 2000)).status, 'cancelled')

  const stage = (name: string, over: object = {}) =>
    start({ collection: collection({ appointment: { stage: name }, ...over }) })
  assert.equal(sole(stage('review')).status, 'awaiting_approval')
  assert.equal(sole(stage('waiting')).status, 'awaiting_partner')
  assert.equal(sole(stage('working')).status, 'in_progress')
  assert.equal(sole(stage('reported')).status, 'in_progress')
  const disputed = sole(stage('disputed'))
  assert.deepEqual([disputed.status, disputed.attentionSince], ['stuck', now])
  const complete = stage('complete')
  assert.deepEqual([sole(complete).status, sole(complete).completedAt], ['completed', now])
  assert.equal(sole(advance(sent(complete), thread({}) as never, now + 1000)), undefined)

  const booked = stage('confirmed')
  assert.equal(sole(booked).status, 'coordinated')
  assert.equal(sole(advance(sent(booked), thread({}) as never, now + 7 * hour)), undefined)
  assert.equal(sole(advance(sent(booked), thread({}) as never, now + hour)).status, 'cancelled')

  const invited = (delivery?: string) =>
    sole(start({ collection: collection({ invites: [{ state: 'pending', delivery }] }) })).status
  assert.equal(invited(), 'contacting')
  assert.equal(invited('delivered'), 'awaiting_partner')
  assert.equal(invited('failed'), 'stuck')
  const withdrawn = start({ collection: collection({ offers: [{ withdrawn: true }, {}] }) })
  assert.deepEqual([sole(withdrawn).status, sole(withdrawn).offersCount], ['offers_received', 1])
})

/** Storage as a chat sees it, for the moments a running worker cannot be made to stop at. */
function memory() {
  const rows = new Map<string, unknown>()
  let alarm: number | null = null
  return {
    rows,
    get: async <T>(k: string) => structuredClone(rows.get(k)) as T | undefined,
    put: async <T>(k: string, v: T) => void rows.set(k, structuredClone(v)),
    delete: async (k: string) => rows.delete(k),
    deleteAll: async () => rows.clear(),
    list: async <T>() => structuredClone(rows) as Map<string, T>,
    getAlarm: async () => alarm,
    setAlarm: async (at: number) => void (alarm = at),
  }
}
const chat = (over: object = {}) => ({
  pending: [],
  language: 'ar',
  lastInbound: Math.floor(Date.now() / 1000),
  proposal: { language: 'ar', until: Date.now() + 60000 },
  ...over,
})

test('TA-16 a fault while noting never fails the write of the chat itself', async () => {
  const { observed } = await import('./wa/admin-events')
  for (const broken of ['read', 'shape'] as const) {
    const db = memory()
    const get = db.get
    if (broken === 'read')
      db.get = async (k: string) => {
        if (k === 'admin') throw new Error('storage')
        return get(k)
      }
    // A record of a shape this code does not expect.
    const record =
      broken === 'shape' ? chat({ collection: { expires: Date.now() + hour, token: 't' } }) : chat()
    await observed(db).put('thread', record)
    assert.deepEqual(db.rows.get('thread'), record, broken)
  }
})

test('TA-16 a change made while the chat hands over is not forgotten', async () => {
  const { observed, handoff } = await import('./wa/admin-events')
  const db = memory()
  const port = observed(db)
  await port.put('thread', chat())
  const env = {
    ADMIN_ID_KEY: KEY,
    WABA_ID: '11',
    PHONE_ID: '22',
    CHATS: {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: async () => {
          // The customer cancels while the relay is still answering.
          await port.put('thread', chat({ proposal: undefined }))
          return new Response(null, { status: 204 })
        },
      }),
    },
  }
  await handoff(env, db, 'chat-id')
  const left = Object.values((db.rows.get('admin') as any).outbox) as any[]
  assert.deepEqual(
    left.map((e) => e.record.status),
    ['cancelled'],
  )
})

test('TA-16 a relay that does not answer does not hold a reply', async (t) => {
  const a = await admin(t)
  if (!a) return
  const held = await a.w.holdNamed(RELAY, '/admin-events')
  await a.w.say(CUSTOMER, 'مرحبا')
  await held.reached()
  // The chat is still handing the first message over when the second arrives.
  await a.w.say(CUSTOMER, 'مرحبا')
  await a.w.settle(CUSTOMER)
  assert.equal(a.w.texts(CUSTOMER).length, 2)
  await held.release()
  await a.w.wake(CUSTOMER)
  await a.drained()
  assert.equal((await a.rows('users')).length, 1)
})

test('TA-16 a number that registers as a partner is never counted as a customer', async (t) => {
  const a = await admin(t)
  if (!a) return
  await a.w.say(CUSTOMER, 'تسجيل مزود')
  await a.drained()
  assert.ok((await a.w.read(CUSTOMER)).profile, 'the message is a registration')
  assert.deepEqual(await a.rows('users'), [])
  assert.deepEqual((await a.delivered()).events, [])
})

test('TA-16 the relay keeps what changed while the console was answering, in batches of 100', async () => {
  const { deliver, enqueue } = await import('./wa/admin-events')
  const db = memory()
  const event = (i: number, version: number) => ({
    type: 'upsert' as const,
    resource: 'users' as const,
    version,
    record: { id: 'us_' + i },
  })
  await enqueue(
    db,
    Array.from({ length: 150 }, (_, i) => event(i, 2)),
  )
  await enqueue(db, [event(1, 1)])
  assert.equal((db.rows.get('event/users/us_1') as any).version, 2, 'an older summary is ignored')
  const sizes: number[] = []
  const env = {
    ADMIN_EVENTS: {
      fetch: async (_: string, init?: RequestInit) => {
        const { events } = JSON.parse(init!.body as string)
        sizes.push(events.length)
        if (sizes.length === 1) await enqueue(db, [event(0, 3)])
        return Response.json({ results: events.map(() => 'applied') })
      },
    },
  } as never
  await deliver(env, db)
  const waiting = () => [...db.rows.keys()].filter((k) => k.startsWith('event/'))
  assert.equal(waiting().length, 51)
  assert.equal((db.rows.get('event/users/us_0') as any).version, 3)
  await deliver(env, db)
  assert.deepEqual([sizes, waiting()], [[100, 51], []])
})

test('TA-16 a request that takes the place of another gets its own id', async () => {
  const { advance } = await import('./wa/admin-events')
  const now = Date.now()
  const preview = (until: number) => ({ proposal: { language: 'ar', until } }) as never
  const quote = (token: string) =>
    ({ collection: { token, expires: now + 5 * hour, language: 'ar', offers: [] } }) as never
  const requests = (state: any) =>
    Object.values<any>(state.outbox).filter((e) => e.resource === 'requests')
  const step = (held: any, thread: never, at: number) => advance({ ...held, outbox: {} }, thread, at)

  const first = advance(undefined, preview(now + 1000), now)
  const edited = step(first, preview(now + 2000), now + 500)
  assert.equal(edited.request!.ref, first.request!.ref, 'a preview changed while open')
  const lapsed = step(first, preview(now + 9000), now + 1500)
  assert.notEqual(lapsed.request!.ref, first.request!.ref, 'a lapsed preview replaced')
  assert.deepEqual(
    requests(lapsed).map((e) => e.record.status),
    ['cancelled', 'awaiting_approval'],
  )
  const one = advance(undefined, quote('a'), now)
  const two = step(one, quote('b'), now + 10)
  assert.notEqual(two.request!.ref, one.request!.ref, 'one quote replaced by another')
  assert.deepEqual(
    requests(two).map((e) => e.record.status),
    ['cancelled', 'awaiting_partner'],
  )
})

test('TA-16 what is noted is written together with the change it describes', async () => {
  const { observed } = await import('./wa/admin-events')
  const db = memory()
  const port = observed(db)
  await port.put('thread', chat())
  // Storage commits writes together only when nothing is awaited between them, so the second must
  // already be issued while the first is still pending.
  const issued: string[] = []
  let release!: () => void
  const pending = new Promise<void>((r) => (release = r))
  const put = db.put
  const remove = db.delete
  db.put = async (k: string, v: unknown) => {
    issued.push('put ' + k)
    await put(k, v)
    await pending
  }
  db.delete = async (k: string) => {
    issued.push('delete ' + k)
    const found = await remove(k)
    await pending
    return found
  }
  const approve = port.put('thread', chat({ proposal: undefined }))
  await sleep(20)
  assert.deepEqual(issued, ['put thread', 'put admin'])
  release()
  await approve

  // The chat expires with its account still there: the record goes, the closing event stays.
  db.put = put
  db.delete = remove
  await port.put('thread', chat())
  let again!: () => void
  const held = new Promise<void>((r) => (again = r))
  db.put = async (k: string, v: unknown) => {
    issued.push('put ' + k)
    await put(k, v)
    await held
  }
  db.delete = async (k: string) => {
    issued.push('delete ' + k)
    const found = await remove(k)
    await held
    return found
  }
  issued.length = 0
  const expire = port.delete!('thread')
  await sleep(20)
  assert.deepEqual(issued, ['delete thread', 'put admin'])
  again()
  await expire
})

test('TA-16 clearing a whole chat keeps the closing event in the same write', async () => {
  const { observed } = await import('./wa/admin-events')
  const db = memory()
  const port = observed(db)
  await port.put('thread', chat())
  db.rows.set('other', 1)
  db.deleteAll = async () => assert.fail('would drop the event before it is written again')
  await port.deleteAll()
  assert.deepEqual([...db.rows.keys()], ['admin'])
  const [request] = Object.values((db.rows.get('admin') as any).outbox).filter(
    (e: any) => e.resource === 'requests',
  ) as any[]
  assert.equal(request.record.status, 'cancelled')
})
