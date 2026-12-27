// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
import { expect, type Page } from './deps'

/** staff1 = owner … in the order of the roles; see the demo account list. */
export async function signIn(page: Page, email = 'staff1@example.test') {
  await page.getByLabel('حساب تجريبي').selectOption(email)
  await page.getByRole('button', { name: 'متابعة' }).click()
  await page.getByLabel('رمز التحقق').fill(await page.getByTestId('demo-code').innerText())
  await page.getByRole('button', { name: 'تحقق ودخول' }).click()
  await expect(page.getByTestId('who')).toBeAttached()
}

export const PROTECTED = [
  '', 'requests', 'requests/R-10042', 'urgent', 'users', 'users/U-1000', 'partners', 'partners/P-100', 'coverage',
  'ai', 'comms', 'finance', 'support', 'support/T-100', 'staff', 'system', 'search?q=R-10042',
]

/** Nothing of the console may be on screen: no sections, records or figures. */
export async function expectClosed(page: Page) {
  for (const selector of ['aside nav', '.layout', 'tbody tr', '.kpi', '.timeline', '[data-testid=who]'])
    await expect(page.locator(selector)).toHaveCount(0)
}
