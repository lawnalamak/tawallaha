import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createNodeVerifier } from '../verifier.js'

const KEY = Buffer.alloc(32, 7)
const make = () => createNodeVerifier({ sealingKey: KEY, scryptCost: 2 ** 10 })
/** Base32 of the RFC 6238 test key "12345678901234567890". */
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'

test('matches the RFC 6238 SHA1 vectors and returns their time step', async () => {
  const v = make()
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']] as const)
    assert.equal(await v.matchTotp(RFC_SECRET, code, seconds * 1000), Math.floor(seconds / 30))
})

test('allows one step of drift each way and no more', async () => {
  const v = make()
  const at = 1111111109 * 1000
  const step = Math.floor(at / 30_000)
  assert.equal(await v.matchTotp(RFC_SECRET, '081804', at + 30_000), step)
  assert.equal(await v.matchTotp(RFC_SECRET, '081804', at - 30_000), step)
  assert.equal(await v.matchTotp(RFC_SECRET, '081804', at + 60_000), undefined)
  for (const bad of ['', '81804', '0818040', 'abcdef', '000000']) assert.equal(await v.matchTotp(RFC_SECRET, bad, at), undefined)
})

test('password hashes are salted, verify only the right password, and nothing verifies for an unknown account', async () => {
  const v = make()
  const first = await v.hashPassword('correct horse battery')
  assert.notEqual(first, await v.hashPassword('correct horse battery'))
  assert.ok(!first.includes('correct horse'))
  assert.equal(await v.verifyPassword('correct horse battery', first), true)
  assert.equal(await v.verifyPassword('correct horse batterz', first), false)
  assert.equal(await v.verifyPassword('correct horse battery', undefined), false)
  assert.equal(await v.verifyPassword('x', 'garbage'), false)
})

test('the default cost is a slow hash', async () => {
  const stored = await createNodeVerifier({ sealingKey: KEY }).hashPassword('correct horse battery')
  assert.match(stored, /^scrypt\$32768\$8\$3\$/)
})

test('sealed secrets hide the value, differ each time and reject tampering or another key', async () => {
  const v = make()
  const sealed = await v.seal(RFC_SECRET)
  assert.ok(!sealed.includes(RFC_SECRET))
  assert.notEqual(sealed, await v.seal(RFC_SECRET))
  assert.equal(await v.open(sealed), RFC_SECRET)
  const bytes = Buffer.from(sealed, 'base64')
  bytes[bytes.length - 1]! ^= 1
  await assert.rejects(v.open(bytes.toString('base64')))
  await assert.rejects(createNodeVerifier({ sealingKey: Buffer.alloc(32, 8) }).open(sealed))
  assert.throws(() => createNodeVerifier({ sealingKey: Buffer.alloc(16) }), /32 bytes/)
})

test('new secrets are 160 bits of base32; common and repetitive passwords are weak', async () => {
  const v = make()
  assert.match(v.newTotpSecret(), /^[A-Z2-7]{32}$/)
  assert.notEqual(v.newTotpSecret(), v.newTotpSecret())
  for (const weak of ['password1234', 'Password1234', '123456789012', 'aaaaaaaaaaaa', 'qwertyuiop12', 'admin@123456', 'tawallaha2026'])
    assert.equal(await v.isWeakPassword(weak), true, weak)
  for (const fine of ['correct horse battery', 'حصان أزرق يركض بعيدا'])
    assert.equal(await v.isWeakPassword(fine), false, fine)
})
