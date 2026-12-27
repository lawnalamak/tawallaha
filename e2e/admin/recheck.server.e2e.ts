// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
import { expect, test, type Page, type Route } from './deps'
import { expectClosed } from './helpers'

const FULL = ['dashboard.view', 'requests.view', 'users.view']
type Mode = 'ok' | 'down' | 'revoked' | 'hang'

/** A fake admin API whose behaviour the test changes while the console is open. No real server is involved. */
async function fakeServer(page: Page) {
  const held: { path: string; route: Route }[] = []
  const server = {
    sessionMode: 'ok' as Mode,
    dataMode: 'ok' as Mode | 'forbidden',
    logoutMode: 'ok' as 'ok' | 'hang',
    role: 'ops_manager',
    permissions: FULL,
    total: 111,
    calls: [] as string[],
    bodies: [] as string[],
    held,
    session() {
      return { staffId: 'S-9', name: 'موظف من الخادم', role: server.role, permissions: server.permissions, mfaVerified: true, expiresAt: Date.now() + 3_600_000, basis: 'actual' }
    },
    rows: () => ({ rows: [], total: server.total, page: 1, pageSize: 25 }),
  }
  await page.route('**/api/admin/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/admin', '')
    server.calls.push(path)
    const body = route.request().postData()
    if (body) server.bodies.push(body)
    if (path === '/auth/logout') return server.logoutMode === 'hang' ? void held.push({ path, route }) : route.fulfill({ status: 204 })
    if (path === '/auth/login') return route.fulfill({ json: { challengeId: 'C1', expiresAt: Date.now() + 60_000 } })
    if (path === '/auth/verify') return route.fulfill({ json: server.session() })
    if (path === '/auth/invite/accept') return route.fulfill({ json: { enrollmentId: 'E1', email: 'invitee@tawallaha.test', secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', expiresInSeconds: 300} })
    if (path === '/auth/invite/confirm' || path === '/auth/invite/cancel') return route.fulfill({ status: 204 })
    const mode = path === '/session' ? server.sessionMode : server.dataMode
    if (mode === 'down') return route.abort('connectionrefused')
    if (mode === 'revoked') return route.fulfill({ status: 401, json: { error: 'unauthenticated' } })
    if (mode === 'forbidden') return route.fulfill({ status: 403, json: { error: 'forbidden' } })
    if (mode === 'hang') return void held.push({ path, route })
    return route.fulfill({ json: path === '/session' ? server.session() : server.rows() })
  })
  return server
}

async function open(page: Page) {
  const server = await fakeServer(page)
  await page.clock.install()
  await page.goto('/admin/#/requests')
  await expect(page.getByTestId('total')).toContainText('111')
  return server
}
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'الأقسام' }).getByRole('link', { name })
async function signInAgain(page: Page) {
  await page.getByLabel('البريد الإلكتروني').fill('someone@tawallaha.test')
  await page.getByLabel('كلمة المرور', { exact: true }).fill('local-test-value')
  await page.getByRole('button', { name: 'متابعة' }).click()
  await page.getByLabel('رمز التحقق').fill('123456')
  await page.getByRole('button', { name: 'تحقق ودخول' }).click()
}
const isHeld = async (page: Page) => {
  await expect(page.getByTestId('unverified')).toBeVisible()
  await expectClosed(page)
  await expect(page.getByText('موظف من الخادم')).toHaveCount(0)
  await expect(page.getByText('111')).toHaveCount(0)
}

test('a lost connection hides everything; recovery checks the role before fetching fresh data', async ({ page, context }) => {
  const server = await open(page)
  server.sessionMode = server.dataMode = 'down'
  await context.setOffline(true)
  await isHeld(page)
  // The browser is back but the server is not.
  await context.setOffline(false)
  await isHeld(page)

  server.sessionMode = server.dataMode = 'ok'
  server.role = 'viewer'
  server.permissions = ['dashboard.view', 'requests.view']
  server.total = 222
  server.calls.length = 0
  await page.clock.runFor(5_000)
  await expect(page.getByTestId('total')).toContainText('222')
  await expect(nav(page, 'الأفراد')).toHaveCount(0)
  await expect(page.getByTestId('who')).toContainText('موظف من الخادم')
  expect(server.calls[0]).toBe('/session')
})

test('an outage the browser does not notice is caught by the periodic check, and old figures never return', async ({ page }) => {
  const server = await open(page)
  server.sessionMode = server.dataMode = 'down'
  await page.clock.runFor(15_000)
  await isHeld(page)

  server.sessionMode = 'ok'
  server.dataMode = 'hang'
  await page.clock.runFor(5_000)
  // Verified again, data not yet answered: the screen is loading, not showing what it had before.
  await expect(page.getByTestId('who')).toBeAttached()
  await expect.poll(() => server.held.length).toBeGreaterThan(0)
  await expect(page.getByText('111')).toHaveCount(0)
})

test('a failing data request triggers a session check at once', async ({ page }) => {
  const server = await open(page)
  server.sessionMode = server.dataMode = 'down'
  await nav(page, 'الأفراد').click()
  await isHeld(page)
})

test('a role change discards the screens and reloads them under the new permissions', async ({ page }) => {
  const server = await open(page)
  server.role = 'viewer'
  server.permissions = ['dashboard.view', 'requests.view']
  server.total = 333
  await page.clock.runFor(15_000)
  await expect(nav(page, 'الأفراد')).toHaveCount(0)
  await expect(page.getByTestId('total')).toContainText('333')
})

test('a forbidden answer removes the data and re-reads the role', async ({ page }) => {
  const server = await open(page)
  server.role = 'viewer'
  server.permissions = ['dashboard.view']
  server.dataMode = 'forbidden'
  await nav(page, 'الأفراد').click()
  await expect(nav(page, 'الأفراد')).toHaveCount(0)
  await expect(page.getByText('111')).toHaveCount(0)
})

test('a revoked session found by the periodic check closes the console', async ({ page }) => {
  const server = await open(page)
  server.sessionMode = server.dataMode = 'revoked'
  await page.clock.runFor(15_000)
  await expect(page.getByTestId('login')).toBeVisible()
  await expectClosed(page)
})

test('a session revoked while disconnected does not come back', async ({ page, context }) => {
  const server = await open(page)
  server.sessionMode = server.dataMode = 'down'
  await context.setOffline(true)
  await isHeld(page)
  server.sessionMode = server.dataMode = 'revoked'
  await context.setOffline(false)
  await expect(page.getByTestId('login')).toBeVisible()
  await expectClosed(page)
})

test('an unanswered check hides the data, and its late success does not bring it back', async ({ page }) => {
  const server = await open(page)
  server.sessionMode = 'hang'
  await page.clock.runFor(15_000)
  await expect.poll(() => server.held.length).toBe(1)
  await page.clock.runFor(8_000)
  await isHeld(page)

  await server.held[0]!.route.fulfill({ json: server.session() })
  await isHeld(page)
  server.sessionMode = 'revoked'
  await page.clock.runFor(5_000)
  await expect(page.getByTestId('login')).toBeVisible()
})

test('data that arrives after sign-out is not shown', async ({ page }) => {
  const server = await open(page)
  server.dataMode = 'hang'
  server.total = 444
  await nav(page, 'الأفراد').click()
  await expect.poll(() => server.held.length).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'خروج' }).click()
  await expect(page.getByTestId('login')).toBeVisible()
  for (const { route } of server.held) await route.fulfill({ json: server.rows() })
  await expect(page.getByTestId('login')).toBeVisible()
  await expectClosed(page)
  await expect(page.getByText('444')).toHaveCount(0)
})

test('a late "revoked" answer for the previous session does not end the new one', async ({ page }) => {
  const server = await open(page)
  server.sessionMode = 'hang'
  await page.clock.runFor(15_000)
  await expect.poll(() => server.held.length).toBe(1)
  await page.getByRole('button', { name: 'خروج' }).click()
  server.sessionMode = 'ok'
  // Sign-out returns to the overview; go back to the list this fake server can answer.
  await page.evaluate(() => (location.hash = '#/requests'))
  await signInAgain(page)
  await expect(page.getByTestId('total')).toContainText('111')
  await server.held[0]!.route.fulfill({ status: 401, json: { error: 'unauthenticated' } })
  await page.clock.runFor(1_000)
  await expect(page.getByTestId('total')).toContainText('111')
  await expect(page.getByTestId('login')).toHaveCount(0)
})

test('signing in again waits for the previous sign-out to be answered', async ({ page }) => {
  const server = await open(page)
  server.logoutMode = 'hang'
  await page.getByRole('button', { name: 'خروج' }).click()
  await signInAgainUntilCode(page)
  expect(server.calls).not.toContain('/auth/login')
  await server.held[0]!.route.fulfill({ status: 204 })
  await expect.poll(() => server.calls).toContain('/auth/login')
})
async function signInAgainUntilCode(page: Page) {
  await page.getByLabel('البريد الإلكتروني').fill('someone@tawallaha.test')
  await page.getByLabel('كلمة المرور', { exact: true }).fill('local-test-value')
  await page.getByRole('button', { name: 'متابعة' }).click()
}

test('an invitation link: activation and sign-in send only token, password and codes', async ({ page }) => {
  const server = await fakeServer(page)
  server.sessionMode = 'revoked'
  await page.goto('/admin/#/invite/fake-invite-token')
  await expect(page.getByLabel('رمز الدعوة')).toHaveValue('fake-invite-token')
  await expect(page.locator('input[type=tel]')).toHaveCount(0)
  await page.getByLabel('كلمة مرور جديدة').fill('fake-invite-password')
  await page.getByLabel('تأكيد كلمة المرور').fill('fake-invite-password')
  await page.getByRole('button', { name: 'متابعة' }).click()
  await page.getByLabel('رمز التحقق').fill('123456')
  await page.getByRole('button', { name: 'تفعيل الحساب' }).click()
  await expect(page.getByRole('status')).toContainText('تم تفعيل الحساب')
  expect(new URL(page.url()).hash).toBe('#/')
  await expectClosed(page)
  expect(server.bodies).toEqual([
    '{"token":"fake-invite-token","password":"fake-invite-password"}',
    '{"enrollmentId":"E1","code":"123456"}',
  ])
})
