/**
 * مواد المتجر من التطبيق المبني مع الخادم الفعلي (محليًا). لا تظهر فيها ردود ولا عروض مولّدة.
 * التشغيل: ابنِ نسخة الخادم ثم `npx tsx e2e/personal/store.shots.ts`.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { defaults, server } from './api.harness'

const root = fileURLToPath(new URL('../..', import.meta.url))
const out = join(root, 'docs/portals/personal/store')
const assets = mkdtempSync(join(tmpdir(), 'tw-shots-'))
mkdirSync(out, { recursive: true })
cpSync(join(root, 'dist/personal-e2e-server'), join(assets, 'app'), { recursive: true })
cpSync(join(root, 'src/portals/personal/public/icons/icon-512.png'), join(out, 'icon-512.png'))

const srv = await server(defaults, { assets })
const site = (await srv.mf.ready).origin
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' })
try {
  // 1080×1920: نسبة 9:16 المقبولة للقطات الهاتف.
  const page = await browser.newPage({
    viewport: { width: 360, height: 640 },
    deviceScaleFactor: 3,
    locale: 'ar-SA',
  })
  const shot = async (name: string) => {
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(600)
    await page.screenshot({ path: join(out, name) })
  }
  await page.goto(site + '/app/#/welcome')
  await shot('phone-1-welcome.png')
  await page.goto(site + '/app/#/signin')
  await shot('phone-2-signin.png')
  await page.getByRole('textbox', { name: 'البريد الإلكتروني' }).fill('store@example.com')
  await page.getByRole('button', { name: 'أرسل الرمز' }).click()
  while (!srv.fake.mail.length) await page.waitForTimeout(100)
  const code = /\d{6}/.exec(srv.fake.mail.at(-1)!.text)![0]
  await page.getByRole('textbox', { name: 'رمز الدخول' }).fill(code)
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
  await page.getByRole('button', { name: 'ابدأ الآن' }).click()
  await shot('phone-3-home.png')
  await page.goto(site + '/app/#/chat')
  await shot('phone-4-chat.png')

  const data = (p: string, type: string) =>
    `data:${type};base64,${readFileSync(join(root, 'src/portals/personal/public', p)).toString('base64')}`
  const banner = await browser.newPage({ viewport: { width: 1024, height: 500 } })
  await banner.setContent(`<!doctype html><html lang="ar" dir="rtl"><style>
    @font-face{font-family:t;src:url(${data('fonts/readex-ar.woff2', 'font/woff2')});font-weight:200 700}
    body{margin:0;width:1024px;height:500px;background:#2055e0;color:#fff;display:flex;align-items:center;
      justify-content:center;gap:56px;font-family:t,sans-serif}
    img{width:300px;height:auto;background:#fff;border-radius:50%;padding:20px}
    h1{margin:0;font-size:96px}p{margin:8px 0 0;font-size:36px}
  </style><img src="${data('brand/friend.webp', 'image/webp')}"><div><h1>تولاها</h1><p>قل وش تبي واترك الباقي علينا</p></div></html>`)
  await banner.evaluate(() => document.fonts.ready)
  await banner.screenshot({ path: join(out, 'feature-1024x500.png') })
} finally {
  await browser.close()
  await srv.stop()
  rmSync(assets, { recursive: true, force: true })
}
