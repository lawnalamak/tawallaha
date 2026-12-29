import assert from 'node:assert/strict'
import test from 'node:test'
import { goBack, routeFromLink } from '../domain/native'

test('a link to a request, the tasks or the alerts opens that screen', () => {
  assert.equal(routeFromLink('tawallahabusiness://open/requests/req_biz_a_1'), '#/requests/req_biz_a_1')
  assert.equal(routeFromLink('tawallahabusiness://open/tasks'), '#/tasks')
  assert.equal(routeFromLink('tawallahabusiness://open/notifications'), '#/notifications')
})

test('nothing else in a link is followed', () => {
  for (const link of [
    'https://tawallaha.com/partners/portal/#/requests/req_1',
    'tawallahabusiness://open/login?code=123456',
    'tawallahabusiness://open/requests/req_1?code=123456',
    'tawallahabusiness://open/requests/../business',
    'tawallahabusiness://open/invite/abc',
    'tawallahabusiness://open/',
    'not a link',
  ])
    assert.equal(routeFromLink(link), null, link)
})

const device = (dialogOpen: boolean) => {
  const done: string[] = []
  const dialog = { dispatchEvent: () => (done.push('close dialog'), true) }
  return {
    done,
    press: (canGoBack: boolean) =>
      goBack({
        openDialog: dialogOpen ? (dialog as unknown as HTMLElement) : null,
        canGoBack,
        back: () => done.push('back'),
        leave: () => done.push('leave'),
      }),
  }
}

test('the back button closes a dialog, then goes back, then leaves the app', () => {
  const withDialog = device(true)
  withDialog.press(true)
  assert.deepEqual(withDialog.done, ['close dialog'])
  const deep = device(false)
  deep.press(true)
  assert.deepEqual(deep.done, ['back'])
  const start = device(false)
  start.press(false)
  assert.deepEqual(start.done, ['leave'])
})
