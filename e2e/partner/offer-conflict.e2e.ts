/**
 * TA-17: one account in two tabs, and a network that drops after the server has saved. The
 * switchboard is a stand-in.
 */
import { expect, type Page } from '@playwright/test'
import { press, sendOffer } from './helpers'
import { open, register, test } from './switchboard-fixture'
import type { ApiServer } from './api-server'

/** The command route, with or without the offer mark in its address. */
const COMMANDS = /\/commands(\?|$)/

const CHANGED = 'تغيّر العرض منذ عرضناه لك'

/** A request with an offer of 200 standing, open in one tab. */
async function offered(page: Page, api: ApiServer) {
  const id = api.board.link(await register(page, api))
  await open(page, `#/requests/${id}`)
  await sendOffer(page, '200')
  return id
}

async function secondTab(page: Page, api: ApiServer, hash: string) {
  const tab = await page.context().newPage()
  await tab.goto(api.url)
  await expect(tab.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible()
  await open(tab, hash)
  return tab
}

/** The server takes the write and saves it; the answer never reaches the tab. */
async function loseAnswer(page: Page, type: string) {
  await page.route(COMMANDS, async (route) => {
    if (route.request().postDataJSON().type !== type) return route.fallback()
    await route.fetch()
    await route.abort()
    await page.unroute(COMMANDS)
  })
}

/** The write never leaves the tab. */
async function loseWrite(page: Page) {
  await page.route(COMMANDS, async (route) => {
    await route.abort()
    await page.unroute(COMMANDS)
  })
}

/** Keeps a tab showing what it shows now, until released. */
async function freeze(page: Page) {
  const block = '**/partner/v1/requests/*'
  await page.route(block, (route) => route.abort())
  return () => page.unroute(block)
}

const refresh = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')))
const notice = (page: Page) => page.locator('.notice').filter({ hasText: CHANGED })
const toast = (page: Page, text: string) => page.locator('.toast').filter({ hasText: text })
const review = (page: Page) => page.getByRole('button', { name: 'راجع قبل الإرسال', exact: true })

async function prepare(page: Page, price: string) {
  await page.getByLabel('السعر', { exact: true }).fill(price)
  await press(page, 'راجع قبل الإرسال')
  await expect(page.getByRole('heading', { name: 'هكذا سيصل عرضك للعميل' })).toBeVisible()
}

test('two tabs change the price and the first answer is lost', async ({ page, api }) => {
  const id = await offered(page, api)
  const other = await secondTab(page, api, `#/requests/${id}/offer`)
  await prepare(other, '190')
  const release = await freeze(other)

  await press(page, 'عدّل العرض')
  await prepare(page, '180')
  await loseAnswer(page, 'revise_offer')
  await press(page, 'أرسل العرض')

  await release()
  await press(other, 'أرسل العرض')
  await expect(notice(other)).toBeVisible()
  await expect(notice(other)).toContainText(/العرض القائم الآن: .*180/)
  await expect(review(other)).toBeDisabled()
  expect(api.board.offerOf(id)).toMatchObject({ price: 180 })
  expect(api.board.writes).toBe(2)

  // The first tab learns that its own change arrived; nothing is sent again.
  await refresh(page)
  await expect(toast(page, 'أُرسل عرضك')).toBeVisible()
  await expect(page.getByRole('button', { name: 'أعد إرسال العرض نفسه' })).toHaveCount(0)

  // Having looked, the second tab may write its own price.
  await press(other, 'راجعت العرض الحالي')
  await expect(notice(other)).toHaveCount(0)
  await prepare(other, '170')
  await press(other, 'أرسل العرض')
  await expect(other.locator('#next-step')).toBeVisible()
  expect(api.board.offerOf(id)).toMatchObject({ price: 170 })
  expect(api.board.writes).toBe(3)
})

test('an offer withdrawn in one tab is not brought back by another', async ({ page, api }) => {
  const id = await offered(page, api)
  const other = await secondTab(page, api, `#/requests/${id}/offer`)
  await prepare(other, '190')
  const release = await freeze(other)

  await press(page, 'اسحب العرض')
  const sheet = page.getByRole('dialog', { name: 'اسحب العرض' })
  await loseAnswer(page, 'withdraw_offer')
  await sheet.getByRole('button', { name: 'اسحب العرض', exact: true }).click()

  await release()
  await press(other, 'أرسل العرض')
  await expect(notice(other)).toContainText(/آخر عرض \(.*200.*\) مسحوب/)
  await expect(review(other)).toBeDisabled()
  expect(api.board.offerOf(id)).toMatchObject({ price: 200, withdrawn: true })
  expect(api.board.writes).toBe(2)

  // The first tab's sheet closes on the state as it stands, so it cannot be pressed again.
  await refresh(page)
  await expect(sheet).toBeHidden()
  await expect(page.getByRole('button', { name: 'أرسل عرضًا', exact: true })).toBeVisible()
})

test('a price that changed under the withdraw sheet is shown before it is withdrawn', async ({
  page,
  api,
}) => {
  const id = await offered(page, api)
  const other = await secondTab(page, api, `#/requests/${id}`)
  await press(page, 'اسحب العرض')
  const sheet = page.getByRole('dialog', { name: 'اسحب العرض' })
  await expect(sheet).toContainText(/العرض القائم الآن: .*200/)
  const release = await freeze(page)
  await sendOffer(other, '150', 'عدّل العرض')

  await release()
  await sheet.getByRole('button', { name: 'اسحب العرض', exact: true }).click()
  await expect(sheet).toBeHidden()
  await expect(toast(page, CHANGED)).toBeVisible()
  expect(api.board.offerOf(id)).toMatchObject({ price: 150, withdrawn: false })

  await press(page, 'اسحب العرض')
  await expect(sheet).toContainText(/العرض القائم الآن: .*150/)
  await sheet.getByRole('button', { name: 'اسحب العرض', exact: true }).click()
  await expect(sheet).toBeHidden()
  expect(api.board.offerOf(id)).toMatchObject({ price: 150, withdrawn: true })
})

test('a saved draft from before a change asks for review', async ({ page, api }) => {
  const id = await offered(page, api)
  await press(page, 'عدّل العرض')
  await page.getByLabel('السعر', { exact: true }).fill('190')
  const other = await secondTab(page, api, `#/requests/${id}`)
  await press(other, 'اسحب العرض')
  const sheet = other.getByRole('dialog', { name: 'اسحب العرض' })
  await sheet.getByRole('button', { name: 'اسحب العرض', exact: true }).click()
  await expect(sheet).toBeHidden()

  await page.reload()
  await expect(notice(page)).toContainText(/آخر عرض \(.*200.*\) مسحوب/)
  await expect(page.getByLabel('السعر', { exact: true })).toHaveValue('190')
  await expect(review(page)).toBeDisabled()
  await press(page, 'راجعت العرض الحالي')
  await expect(review(page)).toBeEnabled()
})

test('an unsent offer is not resent after another tab has offered and withdrawn', async ({
  page,
  api,
}) => {
  const id = api.board.link(await register(page, api))
  await open(page, `#/requests/${id}`)
  const other = await secondTab(page, api, `#/requests/${id}/offer`)
  await press(page, 'أرسل عرضًا')
  await prepare(page, '200')
  await loseWrite(page)
  await press(page, 'أرسل العرض')
  await expect(page.getByRole('button', { name: 'أعد إرسال العرض نفسه' })).toBeVisible()

  await prepare(other, '300')
  await press(other, 'أرسل العرض')
  await expect(other.locator('#next-step')).toBeVisible()
  await press(other, 'اسحب العرض')
  const sheet = other.getByRole('dialog', { name: 'اسحب العرض' })
  await sheet.getByRole('button', { name: 'اسحب العرض', exact: true }).click()
  await expect(sheet).toBeHidden()

  await refresh(page)
  await expect(notice(page)).toContainText(/آخر عرض \(.*300.*\) مسحوب/)
  await expect(page.getByRole('button', { name: 'أعد إرسال العرض نفسه' })).toHaveCount(0)
  // Reviewing leads to the form again, with nothing sent.
  await press(page, 'راجع العرض')
  await expect(review(page)).toBeVisible()
  expect(api.board.offerOf(id)).toMatchObject({ price: 300, withdrawn: true })
  expect(api.board.writes).toBe(2)
})

/*
 * TA-20: the switchboard compares the count of offer changes as it writes, so a change that did not
 * come through the portal is caught even when it lands between the portal's read and its write.
 */

/** Staff set 150 at the switchboard after the portal has read the request, before it writes. */
function changedMidWay(api: ApiServer) {
  api.board.beforeApply = (id) => {
    api.board.beforeApply = null
    api.board.takeElsewhere(id, 150)
  }
}

const applied = (api: ApiServer) =>
  api.board.asked.map((body) => JSON.parse(body)).filter((body) => 'command' in body)

test('a price set at the switchboard mid-send is shown for review, not written over', async ({
  page,
  api,
}) => {
  const id = await offered(page, api)
  await press(page, 'عدّل العرض')
  await prepare(page, '180')
  changedMidWay(api)
  await press(page, 'أرسل العرض')

  await expect(notice(page)).toContainText(/العرض القائم الآن: .*150/)
  await expect(review(page)).toBeDisabled()
  await expect(page.getByRole('button', { name: 'أعد إرسال العرض نفسه' })).toHaveCount(0)
  expect(api.board.offerOf(id)).toMatchObject({ price: 150 })
  // The first offer and the refused change: nothing was sent again on its own.
  expect(applied(api).map((body) => body.expectedOfferRevision)).toEqual([0, 1])

  await press(page, 'راجعت العرض الحالي')
  await prepare(page, '140')
  await press(page, 'أرسل العرض')
  await expect(page.locator('#next-step')).toBeVisible()
  expect(api.board.offerOf(id)).toMatchObject({ price: 140 })
  expect(applied(api).map((body) => body.expectedOfferRevision)).toEqual([0, 1, 2])
})

test('a price set at the switchboard mid-withdrawal is shown before it is withdrawn', async ({
  page,
  api,
}) => {
  const id = await offered(page, api)
  await press(page, 'اسحب العرض')
  const sheet = page.getByRole('dialog', { name: 'اسحب العرض' })
  changedMidWay(api)
  await sheet.getByRole('button', { name: 'اسحب العرض', exact: true }).click()

  await expect(sheet).toBeHidden()
  await expect(toast(page, CHANGED).first()).toBeVisible()
  expect(api.board.offerOf(id)).toMatchObject({ price: 150, withdrawn: false })
  expect(applied(api)).toHaveLength(2)

  await press(page, 'اسحب العرض')
  await expect(sheet).toContainText(/العرض القائم الآن: .*150/)
  await sheet.getByRole('button', { name: 'اسحب العرض', exact: true }).click()
  await expect(sheet).toBeHidden()
  expect(api.board.offerOf(id)).toMatchObject({ price: 150, withdrawn: true })
})

test('a first offer that meets one already set at the switchboard asks for review', async ({
  page,
  api,
}) => {
  const id = api.board.link(await register(page, api))
  await open(page, `#/requests/${id}`)
  await press(page, 'أرسل عرضًا')
  await prepare(page, '200')
  changedMidWay(api)
  await press(page, 'أرسل العرض')

  await expect(notice(page)).toContainText(/العرض القائم الآن: .*150/)
  await expect(review(page)).toBeDisabled()
  expect(api.board.offerOf(id)).toMatchObject({ price: 150, key: null })
  expect(applied(api).map((body) => body.expectedOfferRevision)).toEqual([0])
})

test('with a switchboard from before the count, offers are sent, changed and withdrawn', async ({
  page,
  api,
}) => {
  api.board.old = true
  const id = await offered(page, api)
  await sendOffer(page, '180', 'عدّل العرض')
  expect(api.board.offerOf(id)).toMatchObject({ price: 180 })
  await press(page, 'اسحب العرض')
  const sheet = page.getByRole('dialog', { name: 'اسحب العرض' })
  await sheet.getByRole('button', { name: 'اسحب العرض', exact: true }).click()
  await expect(sheet).toBeHidden()
  expect(api.board.offerOf(id)).toMatchObject({ price: 180, withdrawn: true })
  for (const body of applied(api)) expect(body).not.toHaveProperty('expectedOfferRevision')
  // Never having had a count, there is nothing to check again.
  await expect(unverified(page)).toHaveCount(0)
})

/*
 * TA-21: a switchboard that stops giving the count, such as one rolled back, lifts no condition from
 * a draft, a preview, a sheet or an unconfirmed offer that had it. Nothing is written by itself.
 */
const UNVERIFIED = 'لا نستطيع الآن التحقق من إصدار العرض'
const unverified = (page: Page) => page.locator('.notice').filter({ hasText: UNVERIFIED })
const recheck = (page: Page) => page.getByRole('button', { name: 'أعد التحقق', exact: true })
const previewTitle = (page: Page) => page.getByRole('heading', { name: 'هكذا سيصل عرضك للعميل' })
const revisions = (api: ApiServer) => applied(api).map((body) => body.expectedOfferRevision)

test('a count that goes away closes the preview and holds the draft, even over a reload', async ({
  page,
  api,
}) => {
  const id = await offered(page, api)
  await press(page, 'عدّل العرض')
  await prepare(page, '180')

  api.board.old = true
  await refresh(page)
  await expect(unverified(page)).toContainText(/العرض القائم الآن: .*200/)
  await expect(previewTitle(page)).toHaveCount(0)
  await expect(review(page)).toBeDisabled()
  // Looking at the offer is not a way round: it could not be checked either.
  await expect(page.getByRole('button', { name: 'راجعت العرض الحالي' })).toHaveCount(0)

  await recheck(page).click()
  await expect(unverified(page)).toContainText('تحققنا الآن ولم نحصل عليه بعد')
  await page.reload()
  await expect(page.getByLabel('السعر', { exact: true })).toHaveValue('180')
  await expect(unverified(page)).toBeVisible()
  await expect(review(page)).toBeDisabled()

  api.board.old = false
  await recheck(page).click()
  await expect(unverified(page)).toHaveCount(0)
  await expect(review(page)).toBeEnabled()
  // The count is back and nothing was sent on the strength of that.
  expect(revisions(api)).toEqual([0])

  await prepare(page, '180')
  await press(page, 'أرسل العرض')
  await expect(page.locator('#next-step')).toBeVisible()
  expect(api.board.offerOf(id)).toMatchObject({ price: 180 })
  expect(revisions(api)).toEqual([0, 1])
})

test('a count gone just before the press writes nothing; a change made meanwhile is reviewed', async ({
  page,
  api,
}) => {
  const id = await offered(page, api)
  await press(page, 'عدّل العرض')
  await prepare(page, '180')

  api.board.old = true
  await press(page, 'أرسل العرض')
  await expect(unverified(page)).toBeVisible()
  await expect(review(page)).toBeDisabled()
  await expect(page.getByRole('button', { name: 'أعد إرسال العرض نفسه' })).toHaveCount(0)
  expect(revisions(api)).toEqual([0])

  api.board.takeElsewhere(id, 150)
  api.board.old = false
  await recheck(page).click()
  await expect(notice(page)).toContainText(/العرض القائم الآن: .*150/)
  await expect(unverified(page)).toHaveCount(0)
  await expect(review(page)).toBeDisabled()
  expect(api.board.offerOf(id)).toMatchObject({ price: 150 })
  expect(revisions(api)).toEqual([0])
})

test('the withdraw sheet waits for the count, and opening it again does not forget it', async ({
  page,
  api,
}) => {
  const id = await offered(page, api)
  await press(page, 'اسحب العرض')
  const sheet = page.getByRole('dialog', { name: 'اسحب العرض' })
  const confirm = sheet.getByRole('button', { name: 'اسحب العرض', exact: true })

  api.board.old = true
  await refresh(page)
  await expect(sheet).toContainText(UNVERIFIED)
  await expect(confirm).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await press(page, 'اسحب العرض')
  await expect(sheet).toContainText(UNVERIFIED)
  await expect(confirm).toBeDisabled()

  api.board.old = false
  await recheck(page).click()
  await expect(confirm).toBeEnabled()
  await expect(sheet).not.toContainText(UNVERIFIED)
  expect(api.board.offerOf(id)).toMatchObject({ withdrawn: false })
  expect(revisions(api)).toEqual([0])

  await confirm.click()
  await expect(sheet).toBeHidden()
  expect(api.board.offerOf(id)).toMatchObject({ price: 200, withdrawn: true })
  expect(revisions(api)).toEqual([0, 1])
})

test('an unconfirmed offer is not resent without its count, and is once it is back', async ({
  page,
  api,
}) => {
  const id = api.board.link(await register(page, api))
  await open(page, `#/requests/${id}`)
  await press(page, 'أرسل عرضًا')
  await prepare(page, '200')
  await loseWrite(page)
  await press(page, 'أرسل العرض')
  const resend = page.getByRole('button', { name: 'أعد إرسال العرض نفسه' })
  await expect(resend).toBeVisible()

  api.board.old = true
  await refresh(page)
  await expect(unverified(page)).toBeVisible()
  await expect(resend).toHaveCount(0)
  await page.reload()
  await expect(unverified(page)).toBeVisible()
  await expect(resend).toHaveCount(0)

  api.board.old = false
  await recheck(page).click()
  await expect(resend).toBeVisible()
  expect(api.board.writes).toBe(0)
  await resend.click()
  await expect(page.locator('#next-step')).toBeVisible()
  await expect(resend).toHaveCount(0)
  expect(api.board.offerOf(id)).toMatchObject({ price: 200 })
  expect(revisions(api)).toEqual([0])
})

test('a draft begun before there was a count is held to the one it was later shown', async ({
  page,
  api,
}) => {
  api.board.old = true
  const id = api.board.link(await register(page, api))
  await open(page, `#/requests/${id}/offer`)
  await page.getByLabel('السعر', { exact: true }).fill('200')
  await expect(unverified(page)).toHaveCount(0)

  api.board.old = false
  const counted = page.waitForResponse(/\/requests\/[^/]+\?revision=1/)
  await refresh(page)
  await counted
  await expect
    .poll(() => page.evaluate(() => Object.values(localStorage).join(' ')))
    .toMatch(/"seen":"none\.0"/)

  api.board.old = true
  await page.reload()
  await expect(unverified(page)).toBeVisible()
  await expect(review(page)).toBeDisabled()
  expect(applied(api)).toHaveLength(0)
})
