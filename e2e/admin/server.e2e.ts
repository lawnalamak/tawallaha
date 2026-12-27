// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
import { expect, test, type Page, type Route } from './deps'
import { expectClosed, PROTECTED } from './helpers'

/** Records every call to the admin API and answers it with `reply`. */
async function fakeServer(page: Page, reply: (path: string, route: Route) => unknown) {
  const calls: string[] = []
  await page.route('**/api/admin/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/admin', '')
    calls.push(path)
    await reply(path, route)
  })
  return calls
}
const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body })
const session = (extra: object = {}) => ({
  staffId: 'S-9', name: 'موظف من الخادم', role: 'viewer', permissions: ['dashboard.view', 'requests.view'],
  mfaVerified: true, expiresAt: Date.now() + 3_600_000, basis: 'actual', ...extra,
})
const emptyPage = { rows: [], total: 0, page: 1, pageSize: 25 }

async function expectNoDemo(page: Page) {
  await expect(page.locator('.demo-banner, .auth-demo, [data-testid=demo-code]')).toHaveCount(0)
  await expect(page.getByText(/تجريبي|example\.test/)).toHaveCount(0)
}

const outages: [string, (route: Route) => unknown][] = [
  ['the connection fails', (r) => r.abort('connectionrefused')],
  ['the server errors', (r) => r.fulfill({ status: 500, body: 'boom' })],
  ['a proxy returns an HTML page', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><h1>maintenance</h1>' })],
  ['there is no admin API at all', (r) => r.fulfill({ status: 404, body: 'not found' })],
]
for (const [name, respond] of outages) {
  test(`when ${name}, no page opens and no demo data appears`, async ({ page }) => {
    const calls = await fakeServer(page, (_, route) => respond(route))
    for (const path of ['', 'users', 'finance']) {
      await page.goto(`/#/${path}`)
      await page.reload()
      await expect(page.getByTestId('unavailable')).toBeVisible()
      await expectClosed(page)
      await expectNoDemo(page)
    }
    expect([...new Set(calls)]).toEqual(['/session'])
  })
}

test('without a server at all (nothing faked) the default build stays closed', async ({ page }) => {
  await page.goto('/#/users')
  await expect(page.getByTestId('unavailable')).toBeVisible()
  await expectClosed(page)
  await expectNoDemo(page)
})

test('with no session, direct links show sign-in and request nothing but the session check', async ({ page }) => {
  const calls = await fakeServer(page, (_, route) => json(route, { error: 'unauthenticated' }, 401))
  for (const path of PROTECTED) {
    await page.goto(`/#/${path}`)
    await page.reload()
    await expect(page.getByTestId('login'), path).toBeVisible()
    await expectClosed(page)
  }
  await expectNoDemo(page)
  expect([...new Set(calls)]).toEqual(['/session'])
})

for (const [name, extra] of [['has no verified second factor', { mfaVerified: false }], ['is expired', { expiresAt: 1 }], ['has an unknown role', { role: 'root' }]] as const) {
  test(`a server session that ${name} is not accepted`, async ({ page }) => {
    const calls = await fakeServer(page, (_, route) => json(route, session(extra)))
    await page.goto('/#/users')
    await expect(page.getByTestId('login')).toBeVisible()
    await expectClosed(page)
    expect([...new Set(calls)]).toEqual(['/session'])
  })
}

test('a full server sign-in, then the server ending the session closes the console', async ({ page }) => {
  let state: 'out' | 'in' | 'gone' = 'out'
  const bodies: string[] = []
  await fakeServer(page, (path, route) => {
    if (path === '/auth/login') return (bodies.push(route.request().postData()!), json(route, { challengeId: 'C1', expiresAt: Date.now() + 60_000 }))
    if (path === '/auth/verify') return ((state = 'in'), bodies.push(route.request().postData()!), json(route, session()))
    if (state !== 'in') return json(route, { error: 'unauthenticated' }, 401)
    return json(route, path === '/session' ? session() : emptyPage)
  })
  await page.goto('/#/requests')
  await page.getByLabel('البريد الإلكتروني').fill('someone@tawallaha.test')
  await page.getByLabel('كلمة المرور', { exact: true }).fill('local-test-value')
  await page.getByRole('button', { name: 'متابعة' }).click()
  await page.getByLabel('رمز التحقق').fill('123456')
  await page.getByRole('button', { name: 'تحقق ودخول' }).click()
  await expect(page.getByTestId('who')).toContainText('موظف من الخادم')
  await expect(page.getByTestId('total')).toBeVisible()
  await expectNoDemo(page)
  expect(bodies).toEqual(['{"email":"someone@tawallaha.test","password":"local-test-value"}', '{"challengeId":"C1","code":"123456"}'])

  state = 'gone'
  await page.goto('/#/urgent')
  await expect(page.getByTestId('login')).toBeVisible()
  await expectClosed(page)
})

test('a sign-out the server never received is finished before anything is restored', async ({ page }) => {
  let down = false
  let loggedOut = false
  const calls = await fakeServer(page, (path, route) => {
    if (down) return route.abort('connectionrefused')
    if (path === '/auth/logout') return ((loggedOut = true), route.fulfill({ status: 204 }))
    if (loggedOut) return json(route, { error: 'unauthenticated' }, 401)
    return json(route, path === '/session' ? session() : emptyPage)
  })
  await page.goto('/#/requests')
  await expect(page.getByTestId('total')).toBeVisible()
  down = true
  await page.getByRole('button', { name: 'خروج' }).click()
  await expect(page.getByRole('status')).toContainText('لم يتأكد')
  await expectClosed(page)
  down = false
  calls.length = 0
  await page.reload()
  await expect(page.getByTestId('login')).toBeVisible()
  expect(calls[0]).toBe('/auth/logout')
  await expectClosed(page)
})

test('the page names an icon that the build serves @mobile', async ({ page }) => {
  await page.route('**/api/admin/**', (route) => route.fulfill({ status: 401, json: { error: 'unauthenticated' } }))
  await page.goto('/')
  const href = await page.locator('link[rel="icon"]').evaluate((link: HTMLLinkElement) => link.href)
  expect(new URL(href).origin).toBe(new URL(page.url()).origin)
  const icon = await page.request.get(href)
  expect(icon.status()).toBe(200)
  expect(icon.headers()['content-type']).toBe('image/webp')
})
