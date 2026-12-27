/** The console's own HTTP client against this handler, with what a browser adds: the cookie jar and Origin. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, isValidSession } from '../../../../../shared/contracts/admin/index.js'
import { httpApi } from '../../src/api/http.js'
import { totp } from '../../src/api/totp.js'
import { harness, ORIGIN, PASSWORD } from './harness.js'

test('the console client can invite, activate, sign in, list, act and sign out', async () => {
  const h = await harness()
  await h.addStaff('owner', 'owner')
  const browser = () => {
    let cookie = ''
    const fetcher = (async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers)
      if (cookie) headers.set('cookie', cookie)
      if (init.method === 'POST') headers.set('origin', ORIGIN)
      const response = await h.handle(new Request(url, { ...init, headers }))
      const set = response.headers.get('set-cookie')
      if (set) cookie = set.includes('Max-Age=0') ? '' : set.split(';')[0]!
      return response
    }) as typeof fetch
    return httpApi(`${ORIGIN}/api/admin`, fetcher)
  }
  const fails = (code: string) => (error: unknown) => error instanceof ApiError && error.code === code

  const owner = browser()
  await assert.rejects(owner.session(), fails('unauthenticated'))
  const challenge = await owner.login(h.emailOf('owner'), PASSWORD)
  await assert.rejects(owner.session(), fails('unauthenticated'))
  assert.ok(isValidSession(await owner.verifyCode(challenge.challengeId, await h.code('owner')), h.clock.now))
  assert.equal((await owner.roles()).viewer.includes('dashboard.view'), true)

  const invite = { action: 'staff.add' as const, targetId: 'new', value: 'Invited|i@example.test|viewer', reason: 'fixture reason', idempotencyKey: 'c1' }
  assert.deepEqual(await owner.act(invite), { replayed: false })
  const invited = browser()
  const enrollment = await invited.acceptInvite(h.outbox[0]!.link.split('/invite/')[1]!, PASSWORD)
  await invited.confirmEnrollment(enrollment.enrollmentId, await totp(enrollment.secret, h.clock.now))
  await invited.cancelEnrollment(enrollment.enrollmentId)
  h.clock.now += 30_000
  const second = await invited.login('i@example.test', PASSWORD)
  await invited.verifyCode(second.challengeId, await totp(enrollment.secret, h.clock.now))
  await assert.rejects(invited.list('staff'), fails('forbidden'))
  assert.deepEqual((await invited.overview({ preset: 'week' })).figures.requests, { state: 'not_connected' })
  await assert.rejects(invited.records(), fails('not_built'))

  assert.equal((await owner.list('staff', { q: 'invited', pageSize: 10 })).total, 1)
  await assert.rejects(owner.list('users'), fails('not_connected'))
  await assert.rejects(owner.list('tickets'), fails('not_found'))
  await owner.logout()
  await assert.rejects(owner.session(), fails('unauthenticated'))
  assert.equal(h.errors.length, 0)
})
