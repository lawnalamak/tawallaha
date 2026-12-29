/** طلباتي بتصنيفاتها وبطاقاتها، وترتيب مقارنة العروض بما هو معلوم فقط. */
import { expect, test, type Page } from '@playwright/test'
import type { Offer } from '../../shared/contracts/personal'
import { account, AT, message, mock, request } from './mock'

test.use({ baseURL: 'http://127.0.0.1:4322' })

const offer = (id: string, name: string, extra: Partial<Offer> = {}): Offer => ({
  id,
  requestId: 'r3',
  provider: { name, verified: false },
  price: 200,
  currency: 'SAR',
  priceKind: 'total',
  fees: [],
  included: [],
  excluded: [],
  receivedAt: AT,
  state: 'active',
  saved: false,
  ...extra,
})

const data = () => ({
  a: account('a', {
    requests: [
      request('r1', 'بانتظار موافقة', { status: 'contacting' }),
      request('r2', 'نبحث', { status: 'searching' }),
      request('r3', 'وصلت', { status: 'offers' }),
      request('r4', 'ننفذ', { status: 'in_progress' }),
      request('r5', 'خلص', { status: 'completed' }),
      request('r6', 'ألغي', { status: 'cancelled' }),
    ],
    approvals: [
      {
        id: 'p1',
        requestId: 'r1',
        action: 'contact_provider' as const,
        summary: 'تواصل',
        shares: [],
        state: 'pending' as const,
        createdAt: AT,
      },
    ],
    offers: [
      offer('o1', 'أول', {
        price: 300,
        provider: { name: 'أول', verified: false, rating: 4.9, ratingCount: 10 },
        scheduledStart: '2027-02-03T08:00:00Z',
      }),
      offer('o2', 'ثاني', {
        price: 250,
        fees: [{ label: 'توصيل', amount: 20 }],
        scheduledStart: '2027-02-02T08:00:00Z',
      }),
      offer('o3', 'ثالث', {
        price: 280,
        provider: { name: 'ثالث', verified: true, rating: 3.1, ratingCount: 4 },
      }),
    ],
    messages: [
      message('m1', 'شوف الصورة', {
        requestId: 'r3',
        attachments: [{ id: 'f1', kind: 'image', name: 'صورة.png', url: '/api/personal/files/f1' }],
      }),
    ],
  }),
})

const LABELS = ['الكل', 'تحتاج قرارك', 'جاري البحث', 'وصلت عروض', 'قيد التنفيذ', 'مكتملة', 'ملغاة']

test('تصنيفات الطلبات السبعة، وكل تصنيف يعرض طلباته وحدها', async ({ page }) => {
  await mock(page, data())
  await page.goto('/#/requests')
  const filters = page.locator('.filters button')
  await expect(filters).toHaveText(LABELS.map((l) => new RegExp('^' + l)))
  const titles = page.locator('.request-row strong')
  const shows = async (label: string, expected: string[]) => {
    await filters.filter({ hasText: label }).click()
    await expect(titles).toHaveText(expected)
  }
  await shows('تحتاج قرارك', ['بانتظار موافقة', 'وصلت'])
  await shows('جاري البحث', ['نبحث'])
  await shows('وصلت عروض', ['وصلت'])
  await shows('قيد التنفيذ', ['ننفذ'])
  await shows('مكتملة', ['خلص'])
  await shows('ملغاة', ['ألغي'])
})

test('بطاقة الطلب: صورته وعدد العروض وأقل سعر وزر المتابعة', async ({ page }) => {
  await mock(page, data())
  await page.goto('/#/requests')
  const card = page.locator('.request-row').filter({ hasText: 'وصلت' })
  await expect(card.locator('img.request-thumb')).toHaveAttribute('src', '/api/personal/files/f1')
  await expect(card).toContainText('3 عروض')
  await expect(card).toContainText(/من \u200f?270/)
  await expect(card.locator('.follow')).toHaveText('متابعة')
  const other = page.locator('.request-row').filter({ hasText: 'نبحث' })
  await expect(other.locator('img')).toHaveCount(0)
  await expect(other).not.toContainText('من ')
})

const providers = (page: Page) => page.locator('.compare thead th [dir="auto"]')

test('ترتيب العروض: الأقل سعرًا والأسرع والأعلى تقييمًا، ولا ترشيح دون بيانات من الخادم', async ({
  page,
}) => {
  await mock(page, data())
  await page.goto('/#/requests/r3/compare')
  await expect(providers(page)).toHaveText(['أول', 'ثاني', 'ثالث'])
  const sort = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await sort('الأقل سعرًا')
  await expect(providers(page)).toHaveText(['ثاني', 'ثالث', 'أول'])
  // من لا موعد معلومًا له يأتي آخرًا.
  await sort('الأسرع')
  await expect(providers(page)).toHaveText(['ثاني', 'أول', 'ثالث'])
  await sort('الأعلى تقييمًا')
  await expect(providers(page)).toHaveText(['أول', 'ثالث', 'ثاني'])
  await expect(page.getByText(/الأفضل مطابقة|ترشيح تولاها/)).toHaveCount(0)
})

test('لا يظهر ترتيب لا يملك ما يرتب به', async ({ page }) => {
  const snapshots = data()
  snapshots.a.offers = [
    offer('o1', 'أول'),
    offer('o2', 'ثاني', { priceKind: 'visit' }),
    offer('o9', 'غريب', { requestId: 'r2' }),
  ]
  await mock(page, snapshots)
  await page.goto('/#/requests/r3/compare')
  await expect(providers(page)).toHaveCount(2)
  await expect(page.locator('.sorting button')).toHaveCount(0)
})

test('الإجمالي لا ينكسر على سطرين في شاشة الجوال', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await mock(page, data())
  await page.goto('/#/requests/r3/compare')
  await expect(providers(page)).toHaveCount(3)
  const lines = await page
    .locator('.compare .total')
    // النص ثنائي الاتجاه يعطي عدة مستطيلات على السطر الواحد، فنعدّ الأسطر لا المستطيلات.
    .evaluateAll((els) =>
      els.map((el) => new Set([...el.getClientRects()].map((r) => Math.round(r.top))).size),
    )
  expect(lines).toEqual([1, 1, 1])
})
