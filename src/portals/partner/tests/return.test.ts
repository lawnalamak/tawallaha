/** TA-16: where a person was heading, kept per tab and per account, and never outside the portal. */
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  forgetDestination,
  leaveForWhatsApp,
  peekDestination,
  rememberDestination,
  switchingAccount,
  takeDestination,
} from '../app/destination'

const box = () => {
  const saved = new Map<string, string>()
  return {
    saved,
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
    removeItem: (k: string) => void saved.delete(k),
  }
}
const shared = box()
let tab = box()
globalThis.localStorage = shared as unknown as Storage
/** Switches which tab the code is running in. The shared store stays. */
function inTab(store: ReturnType<typeof box>) {
  tab = store
  globalThis.sessionStorage = store as unknown as Storage
}
beforeEach(() => {
  shared.saved.clear()
  inTab(box())
})

const MINUTE = 60_000

test('each tab goes back to its own request, whatever another tab asked for later', () => {
  const [first, second] = [tab, box()]
  rememberDestination('#/requests/req_1', 0)
  inTab(second)
  rememberDestination('#/requests/req_2', 1)
  inTab(first)
  assert.equal(peekDestination(2), 'requests/req_1')
  assert.equal(takeDestination(2), 'requests/req_1')
  inTab(second)
  assert.equal(takeDestination(2), 'requests/req_2')
})

test('a destination crosses to a new tab only after leaving for WhatsApp', () => {
  rememberDestination('#/requests/req_1', 0)
  inTab(box())
  assert.equal(takeDestination(1), null, 'a tab opened by hand starts at home')

  const signingIn = box()
  inTab(signingIn)
  rememberDestination('#/requests/req_2', 0)
  leaveForWhatsApp(20 * MINUTE)
  inTab(box())
  // The half hour counts from leaving.
  assert.equal(takeDestination(45 * MINUTE), 'requests/req_2')
  assert.equal(takeDestination(45 * MINUTE), null)
})

test('leaving for WhatsApp with nowhere to go takes no other tab’s destination', () => {
  const first = tab
  rememberDestination('#/requests/req_1', 0)
  leaveForWhatsApp(0)
  inTab(box())
  leaveForWhatsApp(1)
  inTab(box())
  assert.equal(takeDestination(2), null)
  inTab(first)
  assert.equal(takeDestination(2), 'requests/req_1')
})

test('a request left behind by an ended session is for that account only', () => {
  rememberDestination('#/requests/req_1', 0, 'biz_a')
  assert.equal(peekDestination(1), 'requests/req_1')
  assert.equal(takeDestination(1, 'biz_b'), null)
  assert.equal(takeDestination(1, 'biz_a'), null, 'and it is gone once another account is in')

  rememberDestination('#/requests/req_1', 0, 'biz_a')
  leaveForWhatsApp(0)
  inTab(box())
  assert.equal(takeDestination(1, 'biz_b'), null, 'also through WhatsApp')

  rememberDestination('#/requests/req_1', 0, 'biz_a')
  assert.equal(takeDestination(1, 'biz_a'), 'requests/req_1')
})

test('switching account on purpose, and invitations, are not tied to the old account', () => {
  rememberDestination('#/invite/DEMOINVITECODE0001', 0, 'biz_a')
  assert.equal(takeDestination(1, 'biz_b'), 'invite/DEMOINVITECODE0001')

  switchingAccount()
  rememberDestination('#/requests/req_1', 0, 'biz_a')
  assert.equal(takeDestination(1, 'biz_b'), 'requests/req_1')
  // Only the next one.
  rememberDestination('#/requests/req_1', 0, 'biz_a')
  assert.equal(takeDestination(1, 'biz_b'), null)
})

test('nothing stored can send the person out of the portal', () => {
  rememberDestination('#/requests/req_1', 0)
  leaveForWhatsApp(0)
  const key = [...tab.saved.keys()][0]
  for (const path of [
    'https://evil.example',
    '//evil.example',
    'requests/req_1/../../x',
    'requests/%2F%2Fevil.example',
    'javascript:alert(1)',
  ]) {
    const record = JSON.stringify({ path, at: 0 })
    tab.saved.set(key, record)
    shared.saved.set(key, record)
    assert.equal(takeDestination(1), null, path)
    tab.saved.set(key, record)
    assert.equal(peekDestination(1), null, path)
    forgetDestination()
  }
  assert.equal(tab.saved.size + shared.saved.size, 0)
})

test('without storage nothing breaks', () => {
  inTab({
    saved: new Map(),
    getItem: () => {
      throw Error('blocked')
    },
    setItem: () => {
      throw Error('blocked')
    },
    removeItem: () => {
      throw Error('blocked')
    },
  })
  rememberDestination('#/requests/req_1', 0)
  leaveForWhatsApp(0)
  forgetDestination()
  assert.equal(takeDestination(1), null)
})

test('the destination is not among the sign-in steps that signing in clears', () => {
  rememberDestination('#/requests/req_1', 0)
  leaveForWhatsApp(0)
  // forgetStored (features/EmailCode) removes every key under this prefix.
  const swept = [...tab.saved.keys()].filter((key) => key.startsWith('tawallaha.partner.'))
  assert.deepEqual(swept, [])
})
