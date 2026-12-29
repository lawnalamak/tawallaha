/**
 * What happens when a new notification arrives while the app is open: a message, a sound that can
 * be muted, and a system notification when the tab is in the background. Delivery to a closed app
 * needs the server and is not covered here.
 */
import { expect, type Page } from '@playwright/test'
import type { LocalServer } from './local-server'
import { test } from './server-test'

const ARRIVED = 'وصلك تنبيه جديد'

type Probe = Window & {
  chimes: number
  asked: number
  shown: { title: string; body?: string }[]
  away: boolean
}

/** Stands in for the speaker, the permission prompt and the service worker of a real device. */
async function device(page: Page, permission: 'default' | 'granted' | 'denied' = 'default') {
  await page.addInitScript((start) => {
    const w = window as unknown as Probe
    w.chimes = 0
    w.asked = 0
    w.shown = []
    w.away = false
    const node = () => ({
      type: '',
      frequency: { value: 0, setValueAtTime() {} },
      gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect(next: unknown) {
        return next
      },
      start() {},
      stop() {},
    })
    class Speaker {
      state = 'running'
      currentTime = 0
      destination = {}
      createOscillator() {
        // One oscillator per chime: two tones on one oscillator.
        return { ...node(), start: () => void w.chimes++ }
      }
      createGain = node
      resume = () => Promise.resolve()
    }
    Object.defineProperty(window, 'AudioContext', { value: Speaker, configurable: true })
    let granted = localStorage.getItem('test.permission') ?? start
    class Notice {
      static get permission() {
        return granted
      }
      static async requestPermission() {
        w.asked++
        granted = 'granted'
        localStorage.setItem('test.permission', granted)
        return granted
      }
    }
    Object.defineProperty(window, 'Notification', { value: Notice, configurable: true })
    const registration = {
      showNotification: async (title: string, options?: { body?: string }) =>
        void w.shown.push({ title, body: options?.body }),
      getNotifications: async () => [],
    }
    Object.defineProperty(navigator, 'serviceWorker', {
      value: {
        register: async () => registration,
        getRegistration: async () => registration,
        ready: Promise.resolve(registration),
        addEventListener() {},
        removeEventListener() {},
      },
      configurable: true,
    })
    Object.defineProperty(document, 'hidden', { get: () => w.away, configurable: true })
  }, permission)
}

/** Adds notifications to what the server answers, as if they had just happened. */
async function inbox(page: Page) {
  const extra: string[] = []
  await page.route('**/partner/v1/workspace', async (route) => {
    const response = await route.fetch()
    if (!response.ok()) return route.fulfill({ response })
    const body = await response.json()
    body.notifications = [
      ...extra.map((id) => ({
        id,
        kind: 'opportunity',
        requestId: null,
        at: new Date().toISOString(),
        read: false,
      })),
      ...body.notifications,
    ]
    await route.fulfill({ response, json: body })
  })
  return async (id: string) => {
    extra.unshift(id)
    await refresh(page)
  }
}

const refresh = async (page: Page) => {
  const answered = page.waitForResponse('**/partner/v1/workspace')
  await page.evaluate(() => void dispatchEvent(new Event('online')))
  await (await answered).finished()
}
const chimes = (page: Page) => page.evaluate(() => (window as unknown as Probe).chimes)
const shown = (page: Page) => page.evaluate(() => (window as unknown as Probe).shown)
const sound = (page: Page) => page.getByRole('switch', { name: 'صوت التنبيه' })
const enable = (page: Page) => page.getByRole('button', { name: 'فعّل تنبيهات المتصفح' })
const open = (page: Page, route: string) =>
  page.evaluate((hash) => void (location.hash = hash), `#/${route}`)

async function signedIn(page: Page, server: LocalServer, business = 'biz_a') {
  await page.goto(server.whatsappLink(business))
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية', exact: true })).toBeVisible()
}

test('what was already waiting makes no noise, and a new one does once', async ({ page, server }) => {
  await device(page)
  const arrive = await inbox(page)
  await signedIn(page, server)
  await refresh(page)
  expect(await chimes(page)).toBe(0)
  await expect(page.getByRole('status')).not.toContainText(ARRIVED)

  await arrive('note_1')
  await expect(page.getByRole('status')).toContainText(ARRIVED)
  expect(await chimes(page)).toBe(1)
  await refresh(page)
  expect(await chimes(page)).toBe(1)
})

test('sound can be muted, the message stays, and the choice is kept', async ({ page, server }) => {
  await device(page)
  const arrive = await inbox(page)
  await signedIn(page, server)
  await open(page, 'notifications')
  await expect(sound(page)).toBeChecked()
  await sound(page).click()
  await expect(sound(page)).not.toBeChecked()
  await arrive('note_1')
  await expect(page.getByRole('status')).toContainText(ARRIVED)
  expect(await chimes(page)).toBe(0)
  await page.reload()
  await expect(sound(page)).not.toBeChecked()
})

test('an account switched under the page announces nothing of its history', async ({
  page,
  context,
  server,
}) => {
  await device(page)
  await signedIn(page, server)
  // Signing in from a second tab changes the session this page is using, without reloading it.
  const other = await context.newPage()
  await other.goto(server.whatsappLink('biz_b'))
  await expect(other.getByRole('heading', { level: 1, name: 'الرئيسية', exact: true })).toBeVisible()
  await other.close()
  await refresh(page)
  await expect(page.getByText('مطبعة المسار').first()).toBeAttached()
  await refresh(page)
  expect(await chimes(page)).toBe(0)
  await expect(page.getByRole('status')).not.toContainText(ARRIVED)
})

test('permission is asked only after saying why, and only when pressed', async ({ page, server }) => {
  await device(page)
  await signedIn(page, server)
  await open(page, 'notifications')
  await expect(page.getByText('تظهر ما دام التطبيق مفتوحًا')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as Probe).asked)).toBe(0)
  await enable(page).click()
  await expect(page.getByText('تنبيهات المتصفح مفعّلة')).toBeVisible()
  await expect(enable(page)).toHaveCount(0)
})

test('a refusal is stated and nothing keeps asking', async ({ page, server }) => {
  await device(page, 'denied')
  await signedIn(page, server)
  await open(page, 'notifications')
  await expect(page.getByText('محظورة من إعدادات المتصفح')).toBeVisible()
  await expect(enable(page)).toHaveCount(0)
})

test('in the background the system notification carries no details', async ({ page, server }) => {
  await device(page, 'granted')
  const arrive = await inbox(page)
  await signedIn(page, server)
  await arrive('note_1')
  expect(await shown(page)).toEqual([])
  await page.evaluate(() => void ((window as unknown as Probe).away = true))
  await arrive('note_2')
  await expect.poll(() => shown(page)).toEqual([{ title: 'تولاها أعمال', body: ARRIVED }])
})
