/**
 * شاشة تعذر الدخول الخاصة بنسخة الإصدار (Availability.tsx)، مع الخادم الحقيقي محليًا.
 * لا يعمل هنا وحده: `release-check.sh` يركبه على نسخة الإصدار باسم availability.pw.ts.
 */
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { defaults, server, type Server } from '../api.harness'

const built = fileURLToPath(new URL('../../../dist/personal-e2e-server', import.meta.url))
const contact = (page: Page) => page.getByRole('link', { name: 'ابدأ طلبك على واتساب' })
const signIn = (page: Page) => page.getByRole('button', { name: 'ابدأ الآن' })

let assets: string
let srv: Server
let site: string

test.beforeAll(async () => {
  assets = mkdtempSync(join(tmpdir(), 'tw-avail-'))
  cpSync(built, join(assets, 'app'), { recursive: true })
  const { RESEND_API_KEY: _, ...noMail } = defaults
  srv = await server(noMail, { assets })
  site = (await srv.mf.ready).origin
})
test.afterAll(async () => {
  await srv.stop()
  rmSync(assets, { recursive: true, force: true })
})

/** يحل محل رد الصحة وحده، لتمثيل عودة الخدمة دون إعادة فتح التطبيق. */
async function health(page: Page) {
  const state = { up: false, asked: 0 }
  await page.route('**/api/personal/health', (route) => {
    state.asked++
    return route.fulfill({ json: { ok: true, email: state.up, whatsapp: false } })
  })
  return state
}

test('البريد وواتساب معطلان: رابط تواصل مباشر بدل أزرار دخول لا تعمل', async ({ page }) => {
  const sent = page.waitForRequest('**/api/personal/health')
  await page.goto(site + '/app/#/welcome')
  expect((await sent).headers()['x-tawallaha-client']).toBe('personal')
  await expect(contact(page)).toHaveAttribute('href', 'https://wa.me/966530999475')
  await expect(signIn(page)).toHaveCount(0)
  await page.goto(site + '/app/#/signin')
  await expect(contact(page)).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'البريد الإلكتروني' })).toHaveCount(0)
})

test('عادت الخدمة: يظهر الدخول عند الرجوع إلى التطبيق دون إعادة فتحه', async ({ page }) => {
  const state = await health(page)
  await page.goto(site + '/app/#/welcome')
  await expect(contact(page)).toBeVisible()
  state.up = true
  // رجع المستخدم من واتساب إلى التطبيق.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(signIn(page)).toBeVisible()
  await expect(contact(page)).toHaveCount(0)
})

test('عادت الخدمة والتطبيق مفتوح أمامه: يظهر الدخول خلال نصف دقيقة', async ({ page }) => {
  await page.clock.install()
  const state = await health(page)
  await page.goto(site + '/app/#/welcome')
  await expect(contact(page)).toBeVisible()
  state.up = true
  await page.clock.fastForward(31_000)
  await expect(signIn(page)).toBeVisible()
})

test('ما دامت الخدمة تعمل لا يتكرر سؤال الصحة', async ({ page }) => {
  await page.clock.install()
  const state = await health(page)
  state.up = true
  await page.goto(site + '/app/#/welcome')
  await expect(signIn(page)).toBeVisible()
  const asked = state.asked
  await page.clock.fastForward(120_000)
  expect(state.asked).toBe(asked)
})
