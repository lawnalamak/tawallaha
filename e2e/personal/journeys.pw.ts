import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

const errors = new WeakMap<Page, string[]>()
test.beforeEach(({ page }) => {
  const list: string[] = []
  errors.set(page, list)
  page.on('pageerror', (e) => list.push(e.message))
  // فشل تحميل مورد أثناء قطع الاتصال المتعمد متوقع لأن عامل الخدمة محجوب في هذه الاختبارات.
  page.on(
    'console',
    (m) =>
      m.type() === 'error' && !m.text().includes('ERR_INTERNET_DISCONNECTED') && list.push(m.text()),
  )
})
test.afterEach(({ page }) => expect(errors.get(page)).toEqual([]))

const box = (page: Page) => page.getByRole('textbox', { name: 'اكتب طلبك هنا…' })
const send = (page: Page) => page.getByRole('button', { name: 'أرسل', exact: true })
const approve = (page: Page) => page.getByRole('button', { name: 'أوافق', exact: true })
const next = (page: Page) => page.getByRole('button', { name: 'محاكاة: الخطوة التالية' })

async function start(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'ابدأ الآن' }).click()
  await expect(box(page)).toBeVisible()
}
async function ask(page: Page, text: string) {
  await page.goto('/#/')
  await box(page).fill(text)
  await send(page).click()
  await expect(page).toHaveURL(/#\/chat/)
  await expect(
    page
      .locator('.message.mine')
      .filter({ hasText: text.slice(0, 40) })
      .first(),
  ).toBeVisible()
}
async function openRequest(page: Page, title: string) {
  await page.goto('/#/requests')
  await page.locator('.request-row').filter({ hasText: title }).click()
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
}
/** يقدّم المحاكاة حتى يظهر العنصر المطلوب. */
async function advanceUntil(page: Page, target: () => Promise<boolean>) {
  for (let i = 0; i < 8; i++) {
    if (await target()) return
    await next(page).click()
    await page.waitForTimeout(120)
  }
  expect(await target()).toBe(true)
}

test('مستخدم جديد: من الترحيب إلى أول طلب دون استبيان', async ({ page }) => {
  await start(page)
  await expect(page.getByRole('heading', { name: 'وش تبي نتولّاه عنك اليوم؟' })).toBeVisible()
  await ask(page, 'أبي أحد يعلّم أبوي على الجوال')
  await expect(page.getByText('حفظت طلبك على هذا الجهاز برقم T-1001')).toBeVisible()
  await openRequest(page, 'أبي أحد يعلّم أبوي على الجوال')
  await expect(page.locator('.timeline li')).toHaveCount(1)
})

for (const existing of [true, false]) {
  test(`ربط الرقم: ${existing ? 'مستخدم واتساب سابق' : 'مستخدم جديد'}`, async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'عندي محادثة على واتساب، اربطها' }).click()
    await page.getByRole('textbox', { name: /رقم الجوال/ }).fill('12')
    await page.getByRole('button', { name: 'أعطني الرمز' }).click()
    await expect(page.getByRole('alert')).toBeVisible()
    await page.getByRole('textbox', { name: /رقم الجوال/ }).fill('٠٥٠١٢٣٤٥٦٧')
    await page.getByRole('button', { name: 'أعطني الرمز' }).click()
    await expect(page.locator('.code')).toHaveText(/^TW-/)
    await page
      .getByRole('button', {
        name: existing ? 'محاكاة: وصل الرمز من مستخدم واتساب سابق' : 'محاكاة: وصل الرمز من مستخدم جديد',
      })
      .click()
    await expect(page.getByRole('heading', { name: 'تم ربط رقمك' })).toBeVisible()
    await expect(page.getByText('4567')).toBeVisible()
    await page.goto('/#/requests')
    await expect(page.locator('.request-row')).toHaveCount(existing ? 1 : 0)
    if (existing) {
      await page.locator('.request-row').click()
      await expect(page.getByRole('link', { name: 'افتح في واتساب' })).toHaveAttribute(
        'href',
        /wa\.me\/966530999475/,
      )
    }
  })
}

test('طلبات متزامنة، وسؤال قبل تكرار نفس الطلب', async ({ page }) => {
  await start(page)
  await ask(page, 'سيارتي تعطلت')
  await ask(page, 'دور لي هدية مناسبة')
  await box(page).fill('سيارتي تعطلت')
  await send(page).click()
  await expect(page.getByText('عندك طلب مفتوح بنفس الكلام')).toBeVisible()
  await page.getByRole('button', { name: 'أكمل على نفس الطلب' }).click()
  await expect(box(page)).toHaveValue('')
  await page.goto('/#/requests')
  await expect(page.locator('.request-row')).toHaveCount(2)
})

test('صور وملفات ورابط وموقع وتسجيل صوتي', async ({ page, context }) => {
  await context.grantPermissions(['geolocation', 'microphone'])
  await context.setGeolocation({ latitude: 24.7136, longitude: 46.6753 })
  await start(page)
  const png = readFileSync('src/portals/personal/public/icons/icon-192.png')
  await page
    .locator('.tools input[type=file]')
    .first()
    .setInputFiles([
      { name: 'القطعة.png', mimeType: 'image/png', buffer: png },
      { name: 'عرض.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 sample') },
    ])
  await page.getByRole('button', { name: 'رابط' }).click()
  await page.getByRole('textbox', { name: 'الصق الرابط' }).fill('javascript:alert(1)')
  await page.getByRole('button', { name: 'إضافة' }).click()
  await expect(page.getByText('الرابط يجب أن يبدأ بـ http أو https.')).toBeVisible()
  await page.getByRole('textbox', { name: 'الصق الرابط' }).fill('https://example.com/part')
  await page.getByRole('button', { name: 'إضافة' }).click()
  await page.getByRole('button', { name: 'موقعي' }).click()
  await expect(page.locator('.draft-attachments .attachment')).toHaveCount(4)
  // التسجيل ثم الإيقاف
  await page.getByRole('button', { name: 'تسجيل صوتي' }).click()
  await page.waitForTimeout(1300)
  await page.getByRole('button', { name: 'إنهاء التسجيل' }).click()
  await expect(page.locator('.draft-attachments .attachment')).toHaveCount(5)
  await send(page).click()
  await expect(page).toHaveURL(/#\/chat/)
  const mine = page.locator('.message.mine')
  await expect(mine.locator('.attachment')).toHaveCount(5)
  await expect(mine.locator('audio')).toHaveAttribute('src', /^blob:/)
  await mine.locator('.thumb').click()
  await expect(page.locator('dialog .preview')).toBeVisible()
})

test('من الطلب إلى العروض والتفاوض والتأكيد والموعد', async ({ page }) => {
  await start(page)
  await ask(page, 'المكيف خربان')
  await openRequest(page, 'المكيف خربان')
  await advanceUntil(page, () => approve(page).isVisible())
  await expect(page.getByText('الذي سيُشارك مع الطرف الآخر')).toBeVisible()
  await expect(page.locator('.offers-summary')).toHaveCount(0)
  await approve(page).click()
  await advanceUntil(page, () => page.getByRole('button', { name: 'قارن العروض' }).isVisible())
  await page.getByRole('button', { name: 'قارن العروض' }).click()
  await expect(page.getByRole('cell', { name: /330/ }).first()).toBeVisible()

  await page.getByRole('button', { name: 'اطلب تخفيض' }).first().click()
  await page.locator('dialog input').fill('٢٠٠')
  await page.getByRole('button', { name: 'اطلبه' }).click()
  await expect(page.getByText('بانتظار رد المزود')).toBeVisible()
  await page.goBack()
  await next(page).click()
  await page.getByRole('button', { name: 'قارن العروض' }).click()
  await expect(page.getByText('قبل التفاوض')).toBeVisible()

  await page.getByRole('button', { name: 'اختر هذا العرض' }).first().click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('رقم جوالك')).toBeVisible()
  await sheet.getByRole('button', { name: 'أوافق' }).click()
  await page.goto('/#/calendar')
  await expect(page.locator('.appointment')).toHaveCount(1)
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: 'أضف للتقويم' }).click()
  expect((await file).suggestedFilename()).toMatch(/\.ics$/)
  await page.goto('/#/notifications')
  await page
    .getByRole('button', { name: /وصل عرض جديد/ })
    .first()
    .click()
  await expect(page.getByRole('heading', { name: 'المكيف خربان', exact: true })).toBeVisible()
})

test('تعديل وإيقاف واستئناف وإلغاء', async ({ page }) => {
  await start(page)
  await ask(page, 'أبي ستائر')
  await openRequest(page, 'أبي ستائر')
  await page.getByRole('button', { name: 'عدّل الطلب' }).click()
  await page.locator('dialog textarea').fill('أبي ستائر رمادية')
  await page.getByRole('button', { name: 'حفظ', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'أبي ستائر رمادية' })).toBeVisible()
  await page.getByRole('button', { name: 'أوقف مؤقتًا' }).click()
  await expect(page.locator('.detail-head .status')).toHaveText('متوقف')
  await page.getByRole('button', { name: 'استأنف' }).click()
  await expect(page.locator('.detail-head .status')).toHaveText('وصلنا')
  await page.getByRole('button', { name: 'ألغِ الطلب' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'ألغِ الطلب' }).click()
  await expect(page.locator('.detail-head .status')).toHaveText('ملغي')
  await expect(page.locator('.manage')).toHaveCount(0)
  await page.goto('/#/requests')
  await page.getByRole('button', { name: /الملغاة/ }).click()
  await expect(page.locator('.request-row')).toHaveCount(1)
})

test('المسودة تبقى، ورسالة بلا اتصال تُرسل مرة واحدة', async ({ page, context }) => {
  await start(page)
  await box(page).fill('مسودة ما أرسلتها')
  await page.waitForTimeout(300)
  await page.reload()
  await expect(box(page)).toHaveValue('مسودة ما أرسلتها')
  await context.setOffline(true)
  await expect(page.locator('.offline')).toBeVisible()
  await send(page).click()
  await expect(page.getByText('محفوظة، تنتظر الاتصال')).toBeVisible()
  await context.setOffline(false)
  await expect(page.getByText('محفوظة، تنتظر الاتصال')).toHaveCount(0)
  await expect(page.locator('.message.mine')).toHaveCount(1)
  await page.reload()
  await expect(page.locator('.message.mine')).toHaveCount(1)
})

test('البحث في المحادثة والرد على رسالة والرسائل الطويلة', async ({ page }) => {
  await start(page)
  await ask(page, 'ابحث لي عن مورد كراتين ' + 'بمقاسات مختلفة '.repeat(50))
  await expect(page.getByRole('button', { name: 'اعرض الكل' })).toBeVisible()
  await ask(page, 'ذكرني بمناسبة')
  await page.getByRole('button', { name: 'ابحث في المحادثة' }).click()
  await page.getByRole('searchbox').fill('كراتين')
  await expect(page.locator('.message')).toHaveCount(1)
  await page.getByRole('button', { name: 'ابحث في المحادثة' }).click()
  const target = page.locator('.message.mine').filter({ hasText: 'ذكرني' })
  await target.getByRole('button', { name: 'رد / نسخ' }).click()
  await target.getByRole('button', { name: 'رد', exact: true }).click()
  await expect(page.locator('.composer .context')).toContainText('ردًا على')
  await box(page).fill('يوم الخميس')
  await send(page).click()
  await expect(page.locator('.message.mine blockquote')).toContainText('ذكرني')
  await page.goto('/#/requests')
  await expect(page.locator('.request-row')).toHaveCount(2)
})

test('التذكيرات: ملف تقويم مقابل تذكير من النظام', async ({ page }) => {
  await start(page)
  await page.goto('/#/calendar')
  await page.getByRole('button', { name: 'تذكير جديد' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('textbox', { name: 'ذكّرني بـ' }).fill('موعد الأسنان')
  await expect(sheet.getByText('التنبيه من تقويمك وليس من تولاها')).toBeVisible()
  const file = page.waitForEvent('download')
  await sheet.getByRole('button', { name: 'حفظ' }).click()
  await file
  await page.getByRole('button', { name: 'تذكير جديد' }).click()
  await sheet.getByRole('textbox', { name: 'ذكّرني بـ' }).fill('دفع الإيجار')
  await sheet.getByText('يذكّرني تولاها').click()
  await expect(sheet.getByText('لن يصلك')).toBeVisible()
  await sheet.getByRole('button', { name: 'حفظ' }).click()
  await expect(page.locator('.rows li')).toHaveCount(2)
  await expect(page.getByText('محفوظ على الجهاز فقط')).toBeVisible()
})

test('دخول البريد التجريبي: كل حساب يرى طلباته فقط، والخروج والعودة', async ({ page }) => {
  async function signIn(email: string) {
    await page.goto('/#/signin')
    await page.getByRole('textbox', { name: 'البريد الإلكتروني' }).fill(email)
    await page.getByRole('button', { name: 'أرسل الرمز' }).click()
    const hint = await page.getByText('رمزك').textContent()
    await page.getByRole('textbox', { name: 'رمز الدخول' }).fill(hint!.match(/\d{6}/)![0])
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'تم الدخول' })).toBeVisible()
  }
  async function signOut() {
    await page.goto('/#/account')
    await page.getByRole('button', { name: 'سجّل الخروج من هذا الجهاز' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'سجّل الخروج من هذا الجهاز' }).click()
    await expect(page).toHaveURL(/#\/welcome/)
  }
  await page.goto('/')
  await page.getByRole('button', { name: 'الدخول بالبريد' }).click()
  await signIn('first@example.com')
  await ask(page, 'طلب الأول')
  await expect(page.locator('.message.mine')).not.toHaveCount(0)
  await signOut()
  await signIn('second@example.com')
  await page.goto('/#/requests')
  await expect(page.locator('.request-row')).toHaveCount(0)
  await signOut()
  await signIn('first@example.com')
  await page.goto('/#/requests')
  await expect(page.locator('.request-row')).toHaveCount(1)
})

test('الذاكرة والمظهر والتقييم وحذف الحساب', async ({ page }) => {
  await start(page)
  await page.goto('/#/account/memory')
  await expect(page.getByRole('button', { name: 'أضف معلومة' })).toHaveCount(0)
  await page.getByRole('switch', { name: 'اسمح لتولاها يتذكر' }).click()
  await expect(page.getByRole('switch', { name: 'اسمح لتولاها يتذكر' })).toBeChecked()
  await page.getByRole('button', { name: 'أضف معلومة' }).click()
  const value = page.getByRole('textbox', { name: /المعلومة/ })
  await value.fill('هويتي 1012345678')
  await expect(page.getByRole('dialog').getByRole('button', { name: 'حفظ' })).toBeDisabled()
  await value.fill('أحب المواعيد الصباحية')
  await page.getByRole('dialog').getByRole('button', { name: 'حفظ' }).click()
  await expect(page.locator('.rows li')).toHaveCount(1)
  await page.getByRole('button', { name: 'حذف أحب المواعيد الصباحية' }).click()
  await expect(page.getByText('الذاكرة فاضية.')).toBeVisible()

  await page.goto('/#/account')
  await page.getByText('داكن', { exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

  await page.goto('/#/account/support')
  await page.getByRole('button', { name: '4 من ٥' }).click()
  await page.getByRole('button', { name: 'أرسل التقييم' }).click()
  await expect(page.getByText('شكرًا، سجلنا تقييمك.')).toBeVisible()

  await page.goto('/#/')
  await ask(page, 'طلب قبل الحذف')
  await page.goto('/#/account')
  const data = page.waitForEvent('download')
  await page.getByRole('button', { name: 'نزّل نسخة من بياناتي' }).click()
  expect(readFileSync((await (await data).path())!, 'utf8')).toContain('طلب قبل الحذف')
  await page.getByRole('button', { name: 'احذف حسابي' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'احذف حسابي' }).click()
  await expect(page).toHaveURL(/#\/welcome/)
  await page.goto('/#/requests')
  await expect(page.locator('.request-row')).toHaveCount(0)
})

const ROUTES = [
  '/',
  '/chat',
  '/requests',
  '/calendar',
  '/account',
  '/account/memory',
  '/account/alerts',
  '/account/privacy',
  '/account/share',
  '/account/legal',
  '/notifications',
  '/link',
  '/signin',
  '/delete-account',
  '/welcome',
]
for (const [locale, lang, dir] of [
  ['ar-SA', 'ar', 'rtl'],
  ['en-US', 'en', 'ltr'],
  ['ur-PK', 'ur', 'rtl'],
  ['hi-IN', 'hi', 'ltr'],
  ['bn-BD', 'bn', 'ltr'],
]) {
  test.describe(lang, () => {
    test.use({ locale })
    test('اللغة والاتجاه، بلا تمرير أفقي على أصغر شاشة، وكل زر له اسم', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 })
      await page.addInitScript(() => localStorage.setItem('tw.welcomed', '1'))
      await page.goto('/')
      await page.locator('.home-empty button').click()
      for (const route of ROUTES) {
        await page.goto('/#' + route)
        await expect(page.locator('html')).toHaveAttribute('lang', lang)
        await expect(page.locator('html')).toHaveAttribute('dir', dir)
        await expect(page.locator('h1').first()).toBeVisible()
        const problems = await page.evaluate(() => ({
          overflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
          unnamed: [...document.querySelectorAll('button, a[href], input, select, textarea')]
            .filter((el) => {
              const input = el as HTMLInputElement
              return !(
                el.getAttribute('aria-label') ||
                el.textContent?.trim() ||
                el.getAttribute('title') ||
                input.labels?.length
              )
            })
            .map((el) => el.outerHTML.slice(0, 80)),
        }))
        expect(problems, route).toEqual({ overflow: 0, unnamed: [] })
      }
    })
  })
}

test.describe('PWA', () => {
  test.use({ serviceWorkers: 'allow' })
  test('الواجهة تفتح دون اتصال بعد أول زيارة', async ({ page, context }) => {
    await start(page)
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    await page.reload()
    await context.setOffline(true)
    await page.reload()
    await expect(box(page)).toBeVisible()
    await expect(page.locator('.offline')).toBeVisible()
    const manifest = await page.evaluate(async () => {
      const href = document.querySelector('link[rel=manifest]')!.getAttribute('href')!
      return (await fetch(href)).json()
    })
    expect(manifest.display).toBe('standalone')
    expect(manifest.icons.length).toBeGreaterThanOrEqual(3)
  })

  // ملفات التخزين المسبق تُجلب دون رأس Origin، وطلبات الخطوط تحمله. خادم يرد بـVary: Origin
  // يجعل المطابقة تخفق ما لم يتجاهلها عامل الخدمة.
  test('الملفات المخزنة مسبقًا تخدم دون اتصال من أول زيارة', async ({ page, context }) => {
    await start(page)
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    await context.setOffline(true)
    const failed: string[] = []
    page.on('requestfailed', (r) => failed.push(new URL(r.url()).pathname))
    await page.reload()
    await page.waitForLoadState('load')
    await page.evaluate(() => document.fonts.ready.then(() => true))
    expect(failed).toEqual([])
    await expect(box(page)).toBeVisible()
  })
})

test('الإبلاغ عن رد المساعد وصفحة حذف الحساب', async ({ page }) => {
  await page.goto('/#/delete-account')
  await expect(page.getByRole('heading', { name: 'احذف حسابي' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'الدخول بالبريد' })).toBeVisible()
  await start(page)
  await ask(page, 'أبي سباك')
  const reply = page.locator('.message.theirs').first()
  await reply.getByRole('button', { name: 'رد / نسخ' }).click()
  await reply.getByRole('button', { name: 'إبلاغ عن الرد' }).click()
  await page.getByRole('button', { name: 'معلومة خاطئة' }).click()
  await expect(page.getByText('وصلنا بلاغك.')).toBeVisible()
})
