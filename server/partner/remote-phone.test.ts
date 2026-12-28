import assert from 'node:assert/strict'
import { test } from 'node:test'
import { authentic, payload, phoneOrigin, phonePrefix } from '../../shared/phone-transport'
import { phoneReady, phoneStatus, remotePhone } from './remote-phone'

test('the remote phone connection only forwards signed phone operations to Tawallaha', async () => {
  const secret = 'c'.repeat(64)
  assert.equal(remotePhone(), undefined)
  assert.equal(remotePhone('bad'), undefined)
  const seen = new Set<string>()
  const send: typeof fetch = async (url, init) => {
    assert.equal(url, phoneOrigin + phonePrefix + 'ready')
    assert.equal(init?.method, 'POST')
    assert.equal(init?.redirect, 'manual')
    assert.equal(init?.body, '{}')
    const headers = new Headers(init?.headers)
    const nonce = headers.get('x-tw-nonce')!
    assert.match(nonce, /^[0-9a-f]{32}$/)
    assert.equal(seen.has(nonce), false)
    seen.add(nonce)
    const at = headers.get('x-tw-time')!
    assert.ok(Math.abs(Date.now() - Number(at)) < 30000)
    assert.ok(await authentic(secret, payload('ready', at, nonce, '{}'), headers.get('x-tw-auth')!))
    return Response.json({ ready: true })
  }
  const client = remotePhone(secret, send)!
  assert.equal(await phoneReady(client), true)
  assert.equal(await phoneReady(client), true)
  for (const url of ['https://example.com/ready', 'https://wa.internal/v1/partner/phone/../admin'])
    await assert.rejects(client.fetch(url, { method: 'POST', body: '{}' }))
  assert.equal(seen.size, 2)
  assert.equal(await phoneReady(remotePhone(secret, async () => new Response(null, {status: 404}))!), false)
  assert.equal(await phoneReady(remotePhone(secret, async () => { throw Error('offline') })!), false)
})

test('readiness fails closed and never echoes a provider response or exception', async () => {
  const probe = (send: typeof fetch) => phoneStatus(remotePhone('c'.repeat(64), send)!)
  assert.equal(await probe(async () => new Response('private', {status: 403})), 'upstream')
  assert.equal(await probe(async () => Response.json({ready: 'true'})), 'invalid')
  assert.equal(await probe(async () => { throw Error('private') }), 'unreachable')
  assert.equal(await probe(async () => { throw new DOMException('slow', 'TimeoutError') }), 'timeout')
  assert.equal(await probe(async () => Response.json({ready: true})), 'ready')
})

test('a redirect cannot move a signed operation to another origin', async () => {
  const client = remotePhone('c'.repeat(64), async () => Response.redirect('https://example.org', 307))!
  await assert.rejects(client.fetch('https://wa.internal/v1/partner/phone/ready',
    {method: 'POST', body: '{}'}), /phone redirect rejected/)
})
