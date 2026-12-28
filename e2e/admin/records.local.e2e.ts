// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
/** Lists and details read through the real server layer, with invented records. Nothing is faked in the browser. */
import { expect, test, type Page } from './deps'
import { signIn, sources } from './local'

const NAV = (page: Page) => page.getByRole('navigation', { name: 'الأقسام' })
const off = (page: Page, label: string) => NAV(page).locator('[aria-disabled=true]').filter({ hasText: label })
const rows = (page: Page) => page.locator('.content tbody tr')
const total = (page: Page) => page.getByTestId('total')
const alert = (page: Page) => page.locator('.content [role=alert]').first()
const closed = (page: Page) => page.getByTestId('unavailable')
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

test.afterEach(async ({ page }) => void (await sources(page, {})))

test('the lists open from the overview, page on the server and show identity masked', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await sources(page, { requests: 'many' })
  await signIn(page, 'lists')
  await page.locator('a.kpi').filter({ has: page.getByText('الطلبات الحالية', { exact: true }) }).click()
  await expect(total(page)).toContainText('60')
  await expect(rows(page)).toHaveCount(25)
  // Stage counts are the server's; where its records begin is stated.
  await expect(page.locator('.stage').first()).toContainText('60')
  await expect(page.getByTestId('covered-since')).toBeVisible()
  await page.getByRole('button', { name: 'التالي' }).click()
  await page.getByRole('button', { name: 'التالي' }).click()
  await expect(rows(page)).toHaveCount(10)
  await expect(page.getByRole('button', { name: 'التالي' })).toBeDisabled()

  await page.goto('/admin/#/users')
  await expect(rows(page)).toHaveCount(2)
  // Individuals are not named: not in the list, and not on their own page.
  await expect(page.getByRole('columnheader', { name: 'الاسم' })).toHaveCount(0)
  await expect(page.locator('.content')).not.toContainText('PRIVATE-FIXTURE-NAME')
  await expect(page.locator('.content')).not.toContainText('PRIVATE-FIXTURE-TEXT')
  await rows(page).first().getByRole('link').click()
  await expect(page.locator('.content')).toContainText('U-1')
  await expect(page.locator('.content')).toContainText('مخفي افتراضيًا')
  await expect(page.locator('.content')).not.toContainText('PRIVATE-FIXTURE-NAME')
  // Operations the server cannot do are not offered.
  await expect(page.getByRole('button', { name: /كشف|حظر/ })).toHaveCount(0)
  await expect(page.getByTestId('read-only')).toBeVisible()

  await page.goto('/admin/#/partners')
  await expect(rows(page)).toHaveCount(5)
  await rows(page).first().getByRole('link').click()
  await expect(page.getByRole('button', { name: /إيقاف|اعتماد/ })).toHaveCount(0)
  await expect(page.getByTestId('read-only')).toBeVisible()
  await page.setViewportSize({ width: 412, height: 915 })
  for (const path of ['requests', 'requests/R-100', 'users', 'partners', 'partners/P-1']) {
    await page.goto(`/admin/#/${path}`)
    await expect(page.locator('.content .empty')).toHaveCount(0)
    expect(await overflow(page), path).toBeLessThanOrEqual(1)
  }
  expect(errors).toEqual([])
})

/** The index names a request by 24 letters; this is how the local server numbers its invented ones. */
const derived = (prefix: string, n: number) => prefix + [...n.toString(16).padStart(24, '0')].map((c) => 'abcdefghijklmnop'[parseInt(c, 16)]).join('')

test('a source read a page at a time is followed by its cursors, not by page numbers', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await sources(page, { requests: 'paged', users: 'paged' })
  await signIn(page, 'paged')
  const next = page.getByRole('button', { name: 'التالي' })
  const previous = page.getByRole('button', { name: 'السابق' })
  await page.goto('/admin/#/requests')
  await expect(rows(page)).toHaveCount(25)
  await expect(total(page)).toContainText('60')
  await expect(page.locator('.stage').first()).toContainText('60')
  await expect(previous).toBeDisabled()
  // Only the column the source keeps an order by can be sorted.
  await expect(page.getByRole('columnheader').getByRole('button')).toHaveText([/أُنشئ/])
  const first = await rows(page).first().textContent()
  await next.click()
  await expect(page).toHaveURL(/cursor=/)
  await next.click()
  await expect(rows(page)).toHaveCount(10)
  await expect(next).toBeDisabled()
  await previous.click()
  await expect(rows(page)).toHaveCount(25)
  await previous.click()
  await expect(rows(page).first()).toHaveText(first!)
  // A filter starts again from the first page.
  await next.click()
  await expect(page).toHaveURL(/cursor=/)
  await page.getByLabel('الحالة', { exact: true }).selectOption('stuck')
  await expect(rows(page)).toHaveCount(6)
  await expect(page).not.toHaveURL(/cursor=/)
  // Where counting would mean reading everything, what is shown is counted and no total is claimed.
  await page.goto(`/admin/#/requests?city=${encodeURIComponent('الرياض')}`)
  await expect(rows(page)).toHaveCount(25)
  await expect(total(page)).toHaveText('25 معروضة، وهناك غيرها')
  // An order the source cannot give is said, not pretended.
  await page.goto('/admin/#/requests?sort=firstResponseMs')
  await expect(page.getByTestId('unsorted')).toBeVisible()
  await expect(rows(page)).toHaveCount(25)

  await page.goto('/admin/#/urgent')
  await expect(rows(page)).toHaveCount(6)
  await expect(total(page)).toContainText('6')
  await page.goto(`/admin/#/search?q=${encodeURIComponent('الرياض')}`)
  await expect(page.locator('.content')).toContainText('(5+)')
  await page.goto(`/admin/#/users/${derived('us_', 1)}`)
  await expect(rows(page)).toHaveCount(10)
  await next.click()
  await expect(rows(page)).toHaveCount(10)
  await expect(previous).toBeEnabled()

  // Before the producer promises completeness, a stage has no count rather than a zero.
  await sources(page, { requests: 'unpromised' })
  await page.goto('/admin/#/requests')
  await expect(page.getByTestId('partial')).toBeVisible()
  await expect(page.locator('.stage b').first()).toHaveText('—')
  await expect(page.locator('.stage b').last()).toHaveText('—')
  await page.setViewportSize({ width: 412, height: 915 })
  expect(await overflow(page)).toBeLessThanOrEqual(1)
  expect(errors).toEqual([])
})

test('a request shows what its source holds and says what it does not', async ({ page }) => {
  await signIn(page, 'detail')
  await page.goto('/admin/#/requests/R-2')
  const content = page.locator('.content')
  await expect(content).toContainText('جهة وهمية: 150 SAR')
  await expect(content).toContainText('وصلت للجهاز')
  // Sections nothing provides are unknown, not empty.
  await expect(page.getByTestId('missing-understanding')).toHaveText('غير متوفر من المصدر')
  await expect(page.getByTestId('missing-timeline')).toHaveText('غير متوفر من المصدر')
  await expect(page.getByRole('button', { name: /تدخل يدوي|إلغاء الطلب/ })).toHaveCount(0)
  await page.goto('/admin/#/requests/R-1')
  await expect(page.getByTestId('missing-offers')).toHaveText('غير متوفر من المصدر')
  await page.goto('/admin/#/requests/R-999')
  await expect(alert(page)).toContainText('السجل غير موجود')
  for (const [mode, text] of [['absent', 'تفاصيل الطلب غير مربوطة'], ['broken', 'تعذر قراءة تفاصيل الطلب']]) {
    await sources(page, { requestDetail: mode })
    await page.goto('/admin/#/requests')
    await page.goto('/admin/#/requests/R-2')
    await expect(page.getByTestId('detail-gap')).toContainText(text)
    await expect(page.locator('.content')).toContainText('R-2')
  }
})

test('each role reaches only its own resources, also by address', async ({ page }) => {
  await signIn(page, 'sup')
  await expect(NAV(page).getByRole('link', { name: 'الأفراد' })).toBeVisible()
  await expect(NAV(page)).not.toContainText('الشركاء')
  await page.goto('/admin/#/partners')
  await expect(alert(page)).toContainText('لا تملك صلاحية')
  await expect(rows(page)).toHaveCount(0)
  await page.goto('/admin/#/requests/R-2')
  await expect(page.locator('.content')).toContainText('150 SAR')
  await expect(page.locator('.content')).not.toContainText('جهة وهمية')
})

test('without a source, the way in is closed with the reason', async ({ page }) => {
  await sources(page, { requests: 'absent' })
  await signIn(page, 'off')
  for (const label of ['العمليات المباشرة', 'يحتاج تدخلًا']) {
    await expect(off(page, label)).toContainText('المصدر غير مربوط')
    await expect(NAV(page).locator('a').filter({ hasText: label })).toHaveCount(0)
  }
  for (const label of ['الذكاء الاصطناعي', 'الاتصالات', 'المالية', 'الدعم والجودة', 'النظام']) await expect(off(page, label)).toContainText('غير مبنية بعد')
  await expect(NAV(page).getByRole('link', { name: 'الشركاء' })).toBeVisible()
  for (const path of ['requests', 'urgent', 'requests/R-1']) {
    await page.goto(`/admin/#/${path}`)
    await expect(closed(page), path).toContainText('مصدرها غير مربوط')
    await expect(rows(page)).toHaveCount(0)
  }
  for (const path of ['ai', 'comms', 'finance', 'support', 'system', 'coverage']) {
    await page.goto(`/admin/#/${path}`)
    await expect(closed(page), path).toContainText('غير مبنية على الخادم')
  }
  // A person's page still opens; the history it cannot read says why.
  await page.goto('/admin/#/users/U-1')
  await expect(closed(page)).toContainText('مصدرها غير مربوط')
  // The search box leaves out what has no source instead of failing.
  await page.goto('/admin/#/search?q=U-1')
  await expect(page.locator('.content')).toContainText('المستخدمون')
  await expect(page.locator('.content [role=alert]')).toHaveCount(0)
})

test('a broken source shows no rows and no count', async ({ page }) => {
  await sources(page, { users: 'broken' })
  await signIn(page, 'broken')
  await page.goto('/admin/#/users')
  await expect(alert(page)).toContainText('مصدر البيانات غير متاح')
  await expect(rows(page)).toHaveCount(0)
  await expect(total(page)).toHaveCount(0)
  await expect(page.getByText('fixture failure')).toHaveCount(0)
})

test('a source with few fields: the rest reads as unknown, and what cannot be filtered is closed', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await sources(page, { requests: 'sparse', users: 'sparse', partners: 'sparse' })
  await signIn(page, 'sparse')
  const card = page.locator('.kpi').filter({ has: page.getByText('عدد الطلبات', { exact: true }) })
  await expect(card.locator('strong')).toHaveText('المصدر لا يوفر هذا الحقل')
  await page.goto('/admin/#/requests')
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).first()).toContainText('—')
  await expect(page.locator('.content')).not.toContainText('NaN')
  await expect(page.getByLabel('المدينة', { exact: true })).toBeDisabled()
  await page.goto('/admin/#/urgent')
  await expect(rows(page)).toHaveCount(1)
  // Whether anyone has it is not known, which is not the same as nobody.
  await expect(rows(page).first()).not.toContainText('غير مسند')
  await page.goto('/admin/#/users')
  await expect(page.locator('.content [aria-disabled=true]').filter({ hasText: 'رصد إساءة' })).toBeVisible()
  await page.goto('/admin/#/users/U-1')
  await expect(page.locator('.content')).not.toContainText('undefined')
  await page.goto('/admin/#/partners')
  await expect(rows(page)).toHaveCount(1)
  await expect(page.locator('.content')).not.toContainText('NaN')
  // The source does not say this partner is a company, so it is not named.
  await expect(rows(page).first()).toContainText('الاسم مخفي')
  await expect(page.locator('.content')).not.toContainText('جهة وهمية')
  await rows(page).first().getByRole('link').click()
  await expect(page.locator('.content')).not.toContainText('NaN')
  await expect(page.locator('.content')).not.toContainText('جهة وهمية')
  await expect(page.locator('.content')).not.toContainText('لا ملاحظات جودة')
  await expect(page.locator('.content')).not.toContainText('فرد')
  // A shared address with a filter the source cannot answer is refused, not shown as empty.
  await page.goto('/admin/#/requests?city=Riyadh')
  await expect(alert(page)).toContainText('لا يوفر')
  await expect(total(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('a partial reading is listed as that, and never given as a total', async ({ page }) => {
  await sources(page, { partners: 'partial' })
  await signIn(page, 'part')
  const card = page.locator('.kpi').filter({ has: page.getByText('عدد الشركاء', { exact: true }) })
  await expect(card.locator('strong')).toHaveText('قراءة جزئية: لا إجمالي')
  // What was read can still be opened and listed.
  await page.locator('a.kpi').filter({ has: page.getByText('عدد الشركاء', { exact: true }) }).click()
  await expect(rows(page)).toHaveCount(5)
  await expect(page.getByTestId('partial')).toBeVisible()
  await expect(total(page)).toHaveText('5 معروضة من قراءة جزئية')
  await expect(page.getByTestId('covered-since')).toHaveCount(0)
  await page.setViewportSize({ width: 412, height: 915 })
  expect(await overflow(page)).toBeLessThanOrEqual(1)
})

test('a source nothing has fed yet is shown as not connected, never as an empty list or a zero', async ({ page }) => {
  await sources(page, { requests: 'silent' })
  await signIn(page, 'silent')
  await page.goto('/admin/#/requests')
  await expect(alert(page)).toContainText('مصدرها غير مربوط')
  await expect(rows(page)).toHaveCount(0)
  await expect(page.getByTestId('total')).toHaveCount(0)
  await page.goto('/admin/#/')
  await expect(page.locator('.content')).toContainText('المصدر غير مربوط')
})

test('a source that stopped vouching is listed as a part: no total, and nothing is said to be absent', async ({ page }) => {
  await sources(page, { requests: 'unpromised', users: 'unpromised' })
  await signIn(page, 'stale')
  await page.goto('/admin/#/urgent')
  await expect(page.getByTestId('partial')).toBeVisible()
  await expect(rows(page)).toHaveCount(6)
  await expect(total(page)).toContainText('قراءة جزئية')
  await expect(total(page)).not.toContainText('طلب يحتاج تدخلًا')
  await page.goto('/admin/#/urgent?priority=critical')
  await expect(page.locator('.content .empty')).toContainText('لا يعني ذلك أنه لا يوجد')
  await page.goto('/admin/#/requests')
  await expect(total(page)).toHaveText('25 معروضة من قراءة جزئية، وهناك غيرها')
  await expect(page.locator('.stage b').first()).toHaveText('—')
  await page.goto('/admin/#/requests?city=جدة')
  await expect(page.locator('.content .empty')).toContainText('لا يعني ذلك أنه لا يوجد')
  await page.goto('/admin/#/search?q=zzzz')
  await expect(page.getByTestId('partial')).toContainText('الطلبات')
})

test('a list that stops being answered takes its rows and counts off the screen', async ({ page }) => {
  // The screen asks again every ten seconds and gives up on an unanswered request after fifteen.
  test.setTimeout(90_000)
  await sources(page, { requests: 'many' })
  await signIn(page, 'hung')
  await page.goto('/admin/#/requests')
  await expect(rows(page)).toHaveCount(25)
  await expect(page.locator('.stage b').first()).toHaveText('60')
  await page.route('**/api/admin/list/requests', () => {})
  await expect(alert(page)).toBeVisible({ timeout: 40_000 })
  await expect(rows(page)).toHaveCount(0)
  await expect(page.locator('.stage b').first()).toHaveText('—')
  await page.unroute('**/api/admin/list/requests')
})

test('the language filter offers the five, finds every form of one, and shows each record as it was sent', async ({ page }) => {
  await sources(page, { users: 'paged' })
  await signIn(page, 'tongues')
  await page.goto('/admin/#/users')
  const filter = page.getByLabel('اللغة', { exact: true })
  await expect(filter.locator('option')).toHaveText([/الكل/, 'العربية', 'English', 'اردو', 'हिन्दी', 'বাংলা'].map((name) => (typeof name === 'string' ? new RegExp(`${name}$`) : name)))
  const languages = page.locator('.content tbody td[data-label="اللغة"]')
  await expect(languages).toHaveText(['العربية', 'বাংলা', 'বাংলা (Latn)'])
  await filter.selectOption('bn')
  await expect(languages).toHaveText(['বাংলা', 'বাংলা (Latn)'])
  await filter.selectOption('ar')
  await expect(languages).toHaveText(['العربية'])
  await filter.selectOption('en')
  await expect(page.locator('.content .empty')).toBeVisible()
})

test('when the source is refused the owner reads why on every screen that shows its records, and no number', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await sources(page, { requests: 'moved', users: 'moved' })
  await signIn(page, 'moved')
  const stopped = page.getByTestId('stopped')
  for (const path of ['', 'users', 'requests', 'urgent']) {
    await page.goto(`/admin/#/${path}`)
    await expect(stopped, path).toContainText('الاستيراد متوقف')
    await expect(stopped, path).toContainText('بهوية غير هوية مصدر السجلات')
    await expect(stopped, path).toContainText('لم يُمسح شيء')
    // How to put it right, and that the new source is not simply taken.
    await expect(stopped, path).toContainText('أزل السطر منه')
    await expect(stopped, path).toContainText('لا يُقبل مصدر جديد تلقائيًا')
    // Nothing of the reader's says which is right, so it is not called a wrong pin; how to find out is said.
    await expect(stopped, path).toContainText('ADMIN_SOURCE_NAME')
    await expect(stopped, path).not.toContainText('المصدر المثبت')
    await expect(stopped, path).not.toContainText('ADMIN_INDEX_NAME')
  }
  await page.goto('/admin/#/users')
  await expect(rows(page)).toHaveCount(3)
  await expect(total(page)).toContainText('قراءة جزئية')
  await page.setViewportSize({ width: 412, height: 915 })
  expect(await overflow(page)).toBeLessThanOrEqual(1)
  expect(errors).toEqual([])
})

test('others see only that the reading is a part', async ({ page }) => {
  await sources(page, { requests: 'moved', users: 'moved' })
  await signIn(page, 'elsewhere')
  for (const path of ['', 'users', 'requests', 'urgent']) {
    await page.goto(`/admin/#/${path}`)
    await expect(page.locator('.content h2, .content table, .content .empty').first(), path).toBeVisible()
    await expect(page.getByTestId('stopped'), path).toHaveCount(0)
    await expect(page.locator('.content'), path).not.toContainText('props.source')
  }
  await page.goto('/admin/#/requests')
  await expect(page.getByTestId('partial')).toBeVisible()
})

test('a binding with no name is explained to the owner with what to add', async ({ page }) => {
  await sources(page, { requests: 'unnamed', users: 'unnamed' })
  await signIn(page, 'unnamed')
  await page.goto('/admin/#/users')
  const stopped = page.getByTestId('stopped')
  await expect(stopped).toContainText('لا يعلن هوية مصدره')
  await expect(stopped).toContainText('props.source')
  await expect(stopped).toContainText('source-precheck')
  await page.setViewportSize({ width: 412, height: 915 })
  expect(await overflow(page)).toBeLessThanOrEqual(1)
})

const WRONG_PRODUCER = [
  // mode, account, what happened, how to put it right
  ['misnamed', 'misnamed', 'غير الاسم المتوقع الذي يعلنه القارئ', 'ADMIN_SOURCE_NAME'],
  ['unset', 'unset', 'لا يعلن الاسم المتوقع لمصدره', 'ADMIN_SOURCE_NAME'],
  ['mismatched', 'mismatched', 'غير الهوية المعلنة في الربط', 'props.producer'],
  ['silentid', 'silentid', 'لا يرسل هوية مصدره', 'ADMIN_SOURCE_CHECK'],
  ['unconfirmed', 'unconfirmed', 'لم تُعلن هويته في الربط', '"producer": "sr_aaaaaaaaaaaaaaaaaaaaaaab"'],
] as const

for (const [mode, account, happened, remedy] of WRONG_PRODUCER)
  test(`a producer that is ${mode} is explained to the owner with what to do`, async ({ page }) => {
    await sources(page, { requests: mode, users: mode })
    await signIn(page, account)
    const stopped = page.getByTestId('stopped')
    for (const path of ['', 'users', 'requests', 'urgent']) {
      await page.goto(`/admin/#/${path}`)
      await expect(stopped, path).toContainText('الاستيراد متوقف')
      await expect(stopped, path).toContainText(happened)
      await expect(stopped, path).toContainText('لم يُمسح شيء')
      await expect(stopped, path).toContainText(remedy)
      // A setting to correct, not a source taken before: no second index is offered for it.
      await expect(stopped, path).toContainText('خطأ في الإعداد')
      await expect(stopped, path).not.toContainText('ADMIN_INDEX_NAME')
    }
    await page.setViewportSize({ width: 412, height: 915 })
    expect(await overflow(page)).toBeLessThanOrEqual(1)
  })

test('the identity a producer offered is shown to nobody but the owner', async ({ page }) => {
  await sources(page, { requests: 'unconfirmed', users: 'unconfirmed' })
  await signIn(page, 'unsure')
  for (const path of ['', 'users', 'requests', 'urgent']) {
    await page.goto(`/admin/#/${path}`)
    await expect(page.locator('.content h2, .content table, .content .empty').first(), path).toBeVisible()
    await expect(page.getByTestId('stopped'), path).toHaveCount(0)
    await expect(page.locator('.content'), path).not.toContainText('sr_')
  }
})

test('a wrong name on the first binding shows others neither the reason nor any name', async ({ page }) => {
  await sources(page, { requests: 'misnamed', users: 'misnamed' })
  await signIn(page, 'misread')
  for (const path of ['', 'users', 'requests', 'urgent']) {
    await page.goto(`/admin/#/${path}`)
    await expect(page.locator('.content h2, .content table, .content .empty').first(), path).toBeVisible()
    await expect(page.getByTestId('stopped'), path).toHaveCount(0)
    await expect(page.locator('.content'), path).not.toContainText('locl')
    await expect(page.locator('.content'), path).not.toContainText('ADMIN_SOURCE_NAME')
  }
})

test('a source pinned before is told apart from a setting error, with the way back to it and away from it', async ({ page }) => {
  await sources(page, { requests: 'pinned', users: 'pinned' })
  await signIn(page, 'pinned')
  const stopped = page.getByTestId('stopped')
  for (const path of ['', 'users', 'requests', 'urgent']) {
    await page.goto(`/admin/#/${path}`)
    await expect(stopped, path).toContainText('المصدر المثبت مختلف')
    await expect(stopped, path).not.toContainText('خطأ في الإعداد')
    await expect(stopped, path).toContainText('local-typo')
    await expect(stopped, path).toContainText('لم يُمسح شيء')
    // Which of the two is right comes first, then the separate index and how to go back.
    await expect(stopped, path).toContainText('تأكد أولًا')
    await expect(stopped, path).toContainText('ADMIN_INDEX_NAME')
    await expect(stopped, path).toContainText('للرجوع احذف السطر')
    await expect(stopped, path).toContainText('لا يُنقل شيء بين الفهرسين')
  }
  await page.goto('/admin/#/users')
  await expect(rows(page)).toHaveCount(3)
  await page.setViewportSize({ width: 412, height: 915 })
  expect(await overflow(page)).toBeLessThanOrEqual(1)
})

test('a pinned producer identity is explained with no name and no identity', async ({ page }) => {
  await sources(page, { requests: 'pinnedid', users: 'pinnedid' })
  await signIn(page, 'pinnedid')
  await page.goto('/admin/#/users')
  const stopped = page.getByTestId('stopped')
  await expect(stopped).toContainText('المصدر المثبت مختلف')
  await expect(stopped).toContainText('ADMIN_INDEX_NAME')
  await expect(stopped).not.toContainText('sr_')
})

test('others see nothing of a wrong pin: no reason, no name, no setting', async ({ page }) => {
  await sources(page, { requests: 'pinned', users: 'pinned' })
  await signIn(page, 'pinread')
  for (const path of ['', 'users', 'requests', 'urgent']) {
    await page.goto(`/admin/#/${path}`)
    await expect(page.locator('.content h2, .content table, .content .empty').first(), path).toBeVisible()
    await expect(page.getByTestId('stopped'), path).toHaveCount(0)
    for (const secret of ['local-typo', 'ADMIN_INDEX_NAME', 'المصدر المثبت']) await expect(page.locator('.content'), path).not.toContainText(secret)
  }
  await page.goto('/admin/#/requests')
  await expect(page.getByTestId('partial')).toBeVisible()
})

test('a separate index is shown as a part, whatever its producer promises', async ({ page }) => {
  await sources(page, { requests: 'recovered', users: 'recovered' })
  await signIn(page, 'recovered')
  await page.goto('/admin/#/users')
  await expect(rows(page)).toHaveCount(3)
  await expect(total(page)).toContainText('قراءة جزئية')
  await expect(page.getByTestId('stopped')).toHaveCount(0)
})

const side = (page: Page) => page.getByTestId('separate-index')
const ON_SIDE = { requests: 'recovered', users: 'recovered', index: 'recovered' }
const ON_FIRST = { requests: 'paged', users: 'paged', index: 'paged' }
const ONE = { request: `requests/rq_${'a'.repeat(24)}`, user: `users/us_${'a'.repeat(24)}` }

test('while a separate index is in use the owner is told on every screen, and cannot dismiss it', async ({ page }) => {
  await sources(page, ON_SIDE)
  await signIn(page, 'side')
  for (const path of ['', 'users', 'requests', 'urgent', ONE.request, ONE.user, 'partners', 'staff', 'system', 'search?q=rq']) {
    await page.goto(`/admin/#/${path}`)
    await expect(side(page), path).toContainText('فهرس منفصل مستعمل')
    await expect(side(page), path).toContainText('after-typo')
    await expect(side(page), path).toContainText('القراءة جزئية')
    await expect(side(page), path).toContainText('السجلات السابقة لم تنتقل')
    await expect(side(page), path).toContainText('ADMIN_INDEX_NAME')
    await expect(side(page).locator('button, a'), path).toHaveCount(0)
  }
  await page.setViewportSize({ width: 412, height: 915 })
  await page.goto('/admin/#/users')
  await expect(side(page)).toBeVisible()
  expect(await overflow(page)).toBeLessThanOrEqual(1)
})

test('the notice goes once the reader is back on the first index, without a reload', async ({ page }) => {
  await sources(page, ON_SIDE)
  await signIn(page, 'sideback')
  await page.goto('/admin/#/users')
  await expect(side(page)).toBeVisible()
  await sources(page, ON_FIRST)
  await expect(side(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(rows(page)).toHaveCount(3)
  await sources(page, ON_SIDE)
  await expect(side(page)).toBeVisible({ timeout: 15_000 })
})

test('others get no notice of a separate index, no name of it and no setting', async ({ page }) => {
  await sources(page, ON_SIDE)
  const answers: Promise<string>[] = []
  page.on('response', (r) => void (r.url().includes('/api/admin/') && answers.push(r.text().catch(() => ''))))
  await signIn(page, 'sideread')
  for (const path of ['', 'users', 'requests', 'urgent', ONE.request, ONE.user]) {
    await page.goto(`/admin/#/${path}`)
    await expect(page.locator('.content h2, .content table, .content .empty').first(), path).toBeVisible()
    await expect(side(page), path).toHaveCount(0)
    for (const secret of ['after-typo', 'ADMIN_INDEX_NAME', 'فهرس منفصل']) await expect(page.locator('body'), path).not.toContainText(secret)
  }
  // Asking the server itself gets the same empty answer.
  expect(await page.evaluate(() => fetch('/api/admin/index', { headers: { 'x-admin-request': '1' } }).then((r) => r.text()))).toBe('{}')
  const all = (await Promise.all(answers)).join('')
  expect(all).toContain('"partial":true')
  expect(all).not.toContain('after-typo')
})

const unverified = (page: Page) => page.getByTestId('unverified-source')
const lost = (index: string) => ({ ...ON_SIDE, index })
const role = (page: Page, account: string, to: string) => page.request.post('/__test__/role', { data: { account, role: to } })
const askedForIndex = (page: Page) => {
  const asked: string[] = []
  page.on('request', (r) => void (r.url().endsWith('/api/admin/index') && asked.push(r.url())))
  return asked
}
const noName = async (page: Page, at = '') => {
  for (const secret of ['after-typo', 'ADMIN_INDEX_NAME', 'فهرس منفصل']) await expect(page.locator('body'), at).not.toContainText(secret)
}
const SOON = { timeout: 25_000 }

test('a reader that stops saying which index it reads leaves the owner told it is unverified, and recovers', async ({ page }) => {
  test.setTimeout(150_000)
  await sources(page, ON_SIDE)
  await signIn(page, 'blind')
  await page.goto('/admin/#/users')
  await expect(side(page)).toContainText('after-typo')
  await expect(unverified(page)).toHaveCount(0)
  // A failing reader, one with nothing to say, one from before the question, and one that never answers.
  for (const how of ['broken', 'silent', 'old', 'hung']) {
    await sources(page, lost(how))
    await expect(unverified(page), how).toContainText('تعذّر التحقق من مصدر السجلات', SOON)
    await expect(unverified(page), how).toContainText('فلا تعتبر المعروض كل السجلات')
    await expect(unverified(page).locator('button, a'), how).toHaveCount(0)
    await expect(side(page), how).toHaveCount(0)
    await noName(page, how)
    // The records themselves still read: it is exactly then that the notice must not be missing.
    await expect(rows(page), how).toHaveCount(3)
    await sources(page, ON_SIDE)
    await expect(side(page), how).toContainText('after-typo', SOON)
    await expect(unverified(page), how).toHaveCount(0)
  }
  await sources(page, ON_FIRST)
  await expect(side(page)).toHaveCount(0, SOON)
  await expect(unverified(page)).toHaveCount(0)
})

test('unverified from the first screen is on every screen, and the console failing to answer is the same', async ({ page }) => {
  test.setTimeout(90_000)
  await sources(page, lost('old'))
  await signIn(page, 'blindfirst')
  for (const path of ['', 'users', 'requests', 'urgent', ONE.request, ONE.user, 'partners', 'staff', 'system', 'search?q=rq']) {
    await page.goto(`/admin/#/${path}`)
    await expect(unverified(page), path).toContainText('تعذّر التحقق من مصدر السجلات')
    await noName(page, path)
  }
  await page.setViewportSize({ width: 412, height: 915 })
  await page.goto('/admin/#/users')
  await expect(unverified(page)).toBeVisible()
  expect(await overflow(page)).toBeLessThanOrEqual(1)

  await sources(page, ON_FIRST)
  await expect(unverified(page)).toHaveCount(0, SOON)
  await page.route('**/api/admin/index', (route) => route.abort())
  await expect(unverified(page)).toContainText('تعذّر التحقق من مصدر السجلات', SOON)
  await page.unroute('**/api/admin/index')
  await expect(unverified(page)).toHaveCount(0, SOON)
})

test('with no record source there is neither a notice nor a question about the index', async ({ page }) => {
  const asked = askedForIndex(page)
  await sources(page, { requests: 'absent', users: 'absent', index: 'absent' })
  await signIn(page, 'bare')
  for (const path of ['', 'users', 'requests', 'partners', 'staff']) {
    await page.goto(`/admin/#/${path}`)
    await expect(page.locator('.content h1')).toBeVisible()
    await expect(unverified(page), path).toHaveCount(0)
    await expect(side(page), path).toHaveCount(0)
  }
  // Longer than the notice waits between questions.
  await page.waitForTimeout(12_000)
  expect(asked).toEqual([])
})

test('a change of role takes the notice away, and gives it back with no name kept from before', async ({ page }) => {
  test.setTimeout(120_000)
  await sources(page, ON_SIDE)
  await signIn(page, 'turned')
  await page.goto('/admin/#/users')
  await expect(side(page)).toContainText('after-typo')

  await role(page, 'turned', 'support')
  await expect(page.getByTestId('who')).toContainText('الدعم', SOON)
  await expect(side(page)).toHaveCount(0)
  await expect(unverified(page)).toHaveCount(0)
  await noName(page)

  await sources(page, lost('broken'))
  await role(page, 'turned', 'owner')
  await expect(unverified(page)).toContainText('تعذّر التحقق من مصدر السجلات', SOON)
  await expect(side(page)).toHaveCount(0)
  await noName(page)
})

test('others are told nothing when the index cannot be learnt', async ({ page }) => {
  const asked = askedForIndex(page)
  await sources(page, lost('old'))
  await signIn(page, 'blindread')
  for (const path of ['', 'users', 'requests']) {
    await page.goto(`/admin/#/${path}`)
    await expect(page.locator('.content h2, .content table, .content .empty').first(), path).toBeVisible()
    await expect(unverified(page), path).toHaveCount(0)
    await expect(page.locator('body'), path).not.toContainText('تعذّر التحقق من مصدر السجلات')
  }
  expect(await page.evaluate(() => fetch('/api/admin/index', { headers: { 'x-admin-request': '1' } }).then((r) => r.text()))).toBe('{}')
  expect(asked).toHaveLength(1)
})
