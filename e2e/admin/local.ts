// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
/** Signing in to the local server, and steering its invented sources. */
import { expect, type Page } from './deps'
import { totp } from '../../src/portals/admin/src/api/totp'
import { expectClosed } from './helpers'

const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'

export async function signIn(page: Page, account: string) {
  await page.goto('/admin/#/')
  await enter(page, account)
}
/** Both factors, on the sign-in screen that is already showing. */
export async function enter(page: Page, account: string) {
  await expect(page.getByTestId('login')).toBeVisible()
  await page.getByLabel(/البريد/).fill(`${account}@example.test`)
  await page.getByLabel(/^كلمة المرور/).fill('fixture horse battery')
  await page.locator('form button.primary').click()
  // The first factor alone shows nothing.
  await expect(page.getByLabel('رمز التحقق')).toBeVisible()
  await expectClosed(page)
  await page.getByLabel('رمز التحقق').fill(await totp(SECRET, Date.now()))
  await page.getByRole('button', { name: 'تحقق ودخول' }).click()
  await expect(page.getByRole('button', { name: 'خروج' })).toBeVisible()
}
export const sources = (page: Page, modes: object) => page.request.post('/__test__/sources', { data: modes })
