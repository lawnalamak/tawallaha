// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
import { expect, test, type Page } from './deps'
import { expectClosed } from './helpers'
import { account, persisted, scan } from './qr'

const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
const EMAIL = 'invitee+ops@tawallaha.test'

/** The real build against a fake server; every request the page makes is recorded. */
async function open(page: Page, extra: object = {}) {
  const server = { confirm: 'ok' as 'ok' | 'expired' | 'bad_code', api: [] as { path: string; body: string }[], all: [] as string[], logged: [] as string[] }
  page.on('request', (r) => server.all.push(`${r.url()} ${JSON.stringify(r.headers())} ${r.postData() ?? ''}`))
  page.on('console', (m) => server.logged.push(m.text()))
  await page.route('**/api/admin/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/admin', '')
    server.api.push({ path, body: route.request().postData() ?? '' })
    if (path === '/session') return route.fulfill({ status: 401, json: { error: 'unauthenticated' } })
    if (path === '/auth/invite/accept') return route.fulfill({ json: { enrollmentId: 'E1', email: EMAIL, secret: SECRET, expiresInSeconds: 300, ...extra } })
    if (path === '/auth/invite/confirm' && server.confirm !== 'ok') return route.fulfill({ status: 401, json: { error: server.confirm } })
    return route.fulfill({ status: 204 })
  })
  await page.goto('/admin/#/invite/fake-invite-token')
  await expect(page.getByLabel('رمز الدعوة')).toHaveValue('fake-invite-token')
  await expect(page).toHaveURL('http://127.0.0.1:4174/admin/#/')
  await page.getByLabel('كلمة مرور جديدة').fill('fake-invite-password')
  await page.getByLabel('تأكيد كلمة المرور').fill('fake-invite-password')
  await page.getByRole('button', { name: 'متابعة' }).click()
  return server
}
const activate = async (page: Page) => {
  await page.getByLabel('رمز التحقق').fill('123456')
  await page.getByRole('button', { name: 'تفعيل الحساب' }).click()
}

test('the key is drawn locally and never leaves the page', async ({ page }) => {
  const server = await open(page)
  expect(account(await scan(page))).toMatchObject({ label: `Tawallaha Admin:${EMAIL}`, secret: SECRET })
  await page.getByRole('button', { name: 'تعذر المسح؟ أدخل المفتاح يدويًا' }).click()
  const during = await persisted(page)
  await activate(page)
  await expect(page.getByRole('status')).toContainText('تم تفعيل الحساب')
  await expect(page.getByTestId('qr')).toHaveCount(0)
  expect(await page.content()).not.toContain('JBSW')
  for (const text of [during, await persisted(page), server.logged.join('\n'), server.all.join('\n')]) {
    expect(text).not.toContain(SECRET)
    expect(text).not.toContain('otpauth')
  }
  expect(server.all.filter((line) => !line.startsWith('http://127.0.0.1:4174/') && !line.startsWith('data:'))).toEqual([])
  // A finished activation is not cancelled, and confirmation carries only the id and the code.
  expect(server.api.map((c) => c.path)).toEqual(['/session', '/auth/invite/accept', '/auth/invite/confirm'])
  expect(server.api[2]!.body).toBe('{"enrollmentId":"E1","code":"123456"}')
  await expectClosed(page)
})

test('a device clock that is hours out does not expire the step', async ({ page }) => {
  await page.clock.install({ time: new Date('2040-01-01T00:00:00Z') })
  await open(page)
  // The five minutes start when the key arrives, so it must be on screen before the clock moves.
  await expect(page.getByTestId('qr')).toBeVisible()
  await page.clock.fastForward('04:00')
  await expect(page.getByTestId('qr')).toBeVisible()
  await page.clock.fastForward('01:05')
  await expect(page.getByTestId('qr')).toHaveCount(0)
})

test('cancelling tells the server to discard the pending key', async ({ page }) => {
  const server = await open(page)
  await expect(page.getByTestId('qr')).toBeVisible()
  await page.getByRole('button', { name: 'إلغاء التفعيل' }).click()
  await expect(page.getByTestId('qr')).toHaveCount(0)
  await expect.poll(() => server.api.at(-1)).toEqual({ path: '/auth/invite/cancel', body: '{"enrollmentId":"E1"}' })
})

test('a server that says the step expired makes the key disappear', async ({ page }) => {
  const server = await open(page)
  server.confirm = 'expired'
  await activate(page)
  await expect(page.getByRole('alert')).toContainText('انتهت صلاحية خطوة التفعيل')
  await expect(page.getByTestId('qr')).toHaveCount(0)
})

test('a wrong code keeps the step open and does not activate', async ({ page }) => {
  const server = await open(page)
  server.confirm = 'bad_code'
  await activate(page)
  await expect(page.getByRole('alert')).toContainText('رمز التحقق غير صحيح')
  await expect(page.getByTestId('qr')).toBeVisible()
  await expect(page.getByRole('status')).toHaveCount(0)
})

for (const [name, extra] of [['is malformed', { secret: 'https://evil.example/?k=1' }], ['is too short', { secret: 'JBSWY3DP' }], ['is missing', { secret: undefined }]] as const) {
  test(`nothing is drawn when the key the server sends ${name}`, async ({ page }) => {
    await open(page, extra)
    await expect(page.getByRole('alert')).toContainText('ردًا غير صالح')
    await expect(page.getByTestId('qr')).toHaveCount(0)
  })
}
