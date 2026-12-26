import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import stage, { PilotChat } from './wa/stage.js'

test('isolated transfer build cannot route traffic or use the existing account', async () => {
  const config = JSON.parse(readFileSync('wrangler.tawallaha-stage.jsonc', 'utf8'))
  assert.equal(config.account_id, '15df3367034fd88059caf04758714436')
  assert.equal(config.name, 'tawallaha-wa-stage')
  assert.equal(config.main, 'server/wa/stage.ts')
  assert.equal(config.workers_dev, false)
  assert.equal(config.preview_urls, false)
  for (const field of ['routes', 'route', 'triggers', 'services', 'env'])
    assert.equal(config[field], undefined)
  assert.deepEqual(config.durable_objects.bindings, [{ name: 'CHATS', class_name: 'PilotChat' }])
  assert.equal(config.vars.PILOT, 'off')
  assert.equal(config.vars.PARTNER_NETWORK, 'off')
  assert.equal(config.vars.AUDIENCE, 'allowlist')
  assert.equal(config.vars.PILOT_SENDERS, undefined)
  for (const path of ['/webhook', '/partners/access', '/partner/session', '/q/session', '/health']) {
    const url = 'https://stage.example' + path
    assert.equal((await stage.fetch(new Request(url, { method: 'POST' }))).status, 503)
    const response = await stage.fetch(new Request(url))
    if (path === '/health') {
      assert.deepEqual(await response.json(), { mode: 'isolated', acceptingTraffic: false })
    } else assert.equal(response.status, 503)
  }
  assert.equal((await PilotChat.prototype.fetch()).status, 503)
  await assert.rejects(PilotChat.prototype.alarm(), /Staging/)
})
