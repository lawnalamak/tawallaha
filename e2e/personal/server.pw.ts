/** نسخة الربط الحقيقي أمام خادم وهمي يلتزم بالعقود. لا يختبر خادم تولاها الفعلي. */
import { expect, test, type Page } from '@playwright/test'
import { commandSchema, PROTOCOL_VERSION, type Snapshot } from '../../shared/contracts/personal'

test.use({ baseURL: 'http://127.0.0.1:4322' })

const empty = (): Snapshot => ({
  protocol: PROTOCOL_VERSION,
  revision: 1,
  account: null,
  messages: [],
  requests: [],
  results: [],
  offers: [],
  approvals: [],
  appointments: [],
  reminders: [],
  memory: [],
  notifications: [],
  preferences: { notifyChannel: 'app', mutedTypes: [], memoryEnabled: false },
  sessions: [],
})

async function server(page: Page, options: { signedIn: boolean; fail?: number }) {
  const state = { ...options, snapshot: empty(), received: [] as string[] }
  await page.addInitScript(() => localStorage.setItem('tw.welcomed', '1'))
  await page.route('**/api/personal/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/personal', '')
    expect(request.headers()['x-tawallaha-client']).toBe('personal')
    if (path === '/link')
      return route.fulfill({
        json: {
          linkId: 'l1',
          code: 'TW-ABC123',
          waUrl: 'https://wa.me/966530999475?text=TW-ABC123',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        },
      })
    if (path === '/link/l1') {
      state.signedIn = true
      return route.fulfill({
        json: {
          state: 'verified',
          account: {
            id: 'a1',
            phoneMasked: '•••• 4567',
            verified: true,
            hasWhatsAppHistory: false,
          },
        },
      })
    }
    if (!state.signedIn) return route.fulfill({ status: 401, json: {} })
    if (path === '/commands') {
      if (state.fail) return route.fulfill({ status: state.fail, json: {} })
      const command = commandSchema.parse(request.postDataJSON())
      state.received.push(command.id)
      if (command.type === 'message.send') {
        state.snapshot.revision++
        state.snapshot.messages.push({
          id: command.id,
          from: 'me',
          at: new Date().toISOString(),
          text: command.text,
          channel: 'app',
          attachments: command.attachments,
          cards: [],
          delivery: 'sent',
        })
      }
    }
    return route.fulfill({ json: state.snapshot })
  })
  return state
}

async function write(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'اكتب طلبك هنا…' }).fill(text)
  await page.getByRole('button', { name: 'أرسل', exact: true }).click()
}

test('بلا جلسة: يُطلب ربط الرقم، والرسالة تنتظر ثم تُرسل مرة واحدة', async ({ page }) => {
  const api = await server(page, { signedIn: false })
  await page.goto('/')
  await expect(page.getByText('اربط رقمك لنستلم طلبك')).toBeVisible()
  await expect(page.locator('.demo-banner')).toHaveCount(0)
  await write(page, 'أبي سباك')
  await expect(page.getByText('محفوظة، تنتظر الاتصال')).toBeVisible()
  await page.locator('.offline').getByRole('button', { name: 'اربط رقم جوالك' }).click()
  await page.getByRole('textbox', { name: /رقم الجوال/ }).fill('0501234567')
  await page.getByRole('button', { name: 'أعطني الرمز' }).click()
  await expect(page.getByRole('link', { name: 'افتح واتساب وأرسل الرمز' })).toBeVisible()
  await expect(page.getByText('محاكاة', { exact: false })).toHaveCount(0)
  await expect.poll(() => api.received.length).toBe(1)
  await page.goto('/#/chat')
  await expect(page.locator('.message.mine')).toHaveCount(1)
  await expect(page.getByText('محفوظة، تنتظر الاتصال')).toHaveCount(0)
})

test('خطأ مؤقت يبقي الرسالة، والرفض يعرض إعادة المحاولة', async ({ page }) => {
  const api = await server(page, { signedIn: true, fail: 503 })
  await page.goto('/#/chat')
  await write(page, 'أبي نجار')
  await expect(page.getByText('محفوظة، تنتظر الاتصال')).toBeVisible()
  api.fail = 422
  await page.reload()
  await expect(page.getByText('لم تُرسل')).toBeVisible()
  api.fail = undefined
  await page.getByRole('button', { name: 'أعد المحاولة' }).click()
  await expect(page.getByText('لم تُرسل')).toHaveCount(0)
  await expect(page.locator('.message.mine')).toHaveCount(1)
  expect(api.received).toHaveLength(1)
})
