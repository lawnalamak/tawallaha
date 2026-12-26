/**
 * التطبيق المبني مع الخادم الحقيقي (workerd + Durable Objects) وتقديم الملفات نفسه، محليًا.
 * البريد والنموذج وحدهما بديلان محليان؛ هذا ليس اختبارًا على الخادم المنشور.
 */
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { defaults, server, type Server } from './api.harness'

const built = fileURLToPath(new URL('../../dist/personal-e2e-server', import.meta.url))
let srv: Server
let site: string
let assets: string

test.beforeAll(async () => {
  assets = mkdtempSync(join(tmpdir(), 'tw-site-'))
  cpSync(built, join(assets, 'app'), { recursive: true })
  srv = await server(defaults, { assets })
  site = (await srv.mf.ready).origin
})
test.afterAll(async () => {
  await srv.stop()
  rmSync(assets, { recursive: true, force: true })
})

test.use({ serviceWorkers: 'allow' })

test('رحلة كاملة: بريد، طلب ورد، مرفق، إعادة فتح، انقطاع، تبديل حساب، حذف', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000)
  const problems: string[] = []
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  page.on('pageerror', (e) => problems.push(e.message))

  const signIn = async (email: string) => {
    await page.goto(site + '/app/#/signin')
    await page.getByRole('textbox', { name: 'البريد الإلكتروني' }).fill(email)
    await page.getByRole('button', { name: 'أرسل الرمز' }).click()
    await expect.poll(() => srv.fake.mail.filter((m) => m.to === email).length).toBeGreaterThan(0)
    const code = /\d{6}/.exec(srv.fake.mail.filter((m) => m.to === email).at(-1)!.text)![0]
    await page.getByRole('textbox', { name: 'رمز الدخول' }).fill(code)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.getByRole('button', { name: 'ابدأ الآن' }).click()
    // الداخل من رابط مباشر يصل للرئيسية ولا يعود لشاشة الترحيب.
    await expect(page).toHaveURL(/#\/$/)
    await expect(page.locator('.welcome')).toHaveCount(0)
  }
  const said = (text: string) => page.locator('.messages').getByText(text)
  const send = async (text: string) => {
    await page.goto(site + '/app/#/chat')
    await page.getByRole('textbox', { name: 'اكتب طلبك هنا…' }).fill(text)
    await page.getByRole('button', { name: 'أرسل', exact: true }).click()
  }

  srv.fake.model = () => ({ reply: 'أبشر، في أي حي؟' })
  await signIn('first@example.com')
  await send('أبي دهان لغرفتين')
  await expect(said('أبشر، في أي حي؟')).toBeVisible({ timeout: 10_000 })

  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'wall.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      ),
    })
  await page.getByRole('button', { name: 'أرسل', exact: true }).click()
  await expect(said('أبشر، في أي حي؟')).toHaveCount(2, { timeout: 10_000 })
  expect(srv.fake.ai.some((c) => JSON.stringify(c.body).includes('input_image'))).toBe(true)

  // إعادة فتح التطبيق: المحادثة من الخادم.
  await page.reload()
  await expect(said('أبي دهان لغرفتين').first()).toBeVisible()

  // انقطاع ثم عودة: تبقى الرسالة في الانتظار وتصل مرة واحدة.
  await context.setOffline(true)
  await page.getByRole('textbox', { name: 'اكتب طلبك هنا…' }).fill('وأبي اللون أبيض')
  await page.getByRole('button', { name: 'أرسل', exact: true }).click()
  await expect(said('وأبي اللون أبيض')).toBeVisible()
  await context.setOffline(false)
  await expect(said('أبشر، في أي حي؟')).toHaveCount(3, { timeout: 15_000 })
  await expect(page.locator('.messages .mine').getByText('وأبي اللون أبيض')).toHaveCount(1)

  // حساب ثانٍ على الجهاز نفسه لا يرى شيئًا من الأول.
  await page.goto(site + '/app/#/account')
  await page.getByRole('button', { name: 'سجّل الخروج من هذا الجهاز' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'سجّل الخروج من هذا الجهاز' }).click()
  // الخروج ينقل إلى الترحيب عند اكتماله؛ الانتقال قبله يسابقه.
  await expect(page).toHaveURL(/#\/welcome/)
  await signIn('second@example.com')
  await page.goto(site + '/app/#/chat')
  await expect(page.getByRole('textbox', { name: 'اكتب طلبك هنا…' })).toBeVisible()
  await expect(said('أبي دهان لغرفتين')).toHaveCount(0)

  // حذف الحساب من رابطه المستقل.
  await page.goto(site + '/app/#/delete-account')
  await page.getByRole('button', { name: 'احذف حسابي' }).click()
  await page.getByRole('button', { name: 'احذف حسابي' }).last().click()
  await expect(page.getByText('تم الحذف.')).toBeVisible()
  expect(problems.filter((p) => !/Failed to load resource|ERR_INTERNET/.test(p))).toEqual([])
})

test('صفحة خصوصية التطبيق ورابط حذف الحساب', async ({ page }) => {
  const response = await page.goto(site + '/app/privacy.html')
  expect(response!.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'سياسة خصوصية تطبيق تولاها' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Tawallaha app privacy policy' })).toBeVisible()
  await expect(page.locator('a[href="./#/delete-account"]').first()).toBeVisible()
})
