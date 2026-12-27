// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
/** What the console asks on its own must not look like a person at the screen. */
import { expect, test } from './deps'
import { signIn } from './local'

test('only requests that follow real input carry the mark that keeps a session alive', async ({ page }) => {
  await page.clock.install()
  const marks: (string | undefined)[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/admin/')) marks.push(request.headers()['x-admin-activity'])
  })
  await signIn(page, 'watch')
  const answered = () => page.waitForResponse((r) => r.url().endsWith('/api/admin/session'))
  const poll = async () => {
    const reply = answered()
    await page.clock.fastForward(15_000)
    await reply
  }
  // The clicks that signed in are reported by one of these; after that, nobody is touching anything.
  await poll()
  await poll()
  marks.length = 0
  await poll()
  await poll()
  expect(marks.length).toBeGreaterThan(1)
  expect(marks.filter(Boolean)).toEqual([])

  // Scrolling is someone reading, even when nothing is clicked. The wheel returns before the page has it.
  await page.evaluate(() => addEventListener('wheel', () => (window.wheeled = true), { once: true }))
  await page.mouse.wheel(0, 400)
  await expect.poll(() => page.evaluate(() => window.wheeled)).toBe(true)
  await poll()
  // Whatever is asked at that moment carries the word, since none of it has been answered yet; nothing asked after does.
  expect(marks.filter(Boolean).length).toBeGreaterThan(0)
  marks.length = 0
  await poll()
  expect(marks.filter(Boolean)).toEqual([])

  await page.locator('aside nav a').nth(1).click()
  await poll()
  expect(marks.filter(Boolean).length).toBeGreaterThan(0)
})
