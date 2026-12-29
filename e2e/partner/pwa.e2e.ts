/**
 * The installable web app: its manifest, icons and service worker, against the server build. The
 * live host has to serve the manifest and the worker before any of this works there.
 */
import { expect } from '@playwright/test'
import { test } from './server-test'

test.use({ serviceWorkers: 'allow' })

test('the manifest names the app and its icons are served', async ({ page, server }) => {
  await page.goto(server.url)
  const href = await page.locator('link[rel="manifest"]').getAttribute('href')
  const manifest = await page.request.get(new URL(href!, page.url()).href)
  expect(manifest.ok()).toBe(true)
  const app = await manifest.json()
  expect(app).toMatchObject({
    name: 'تولاها أعمال',
    display: 'standalone',
    start_url: './',
    scope: './',
    dir: 'rtl',
  })
  const sizes = app.icons.map((i: { sizes: string; purpose?: string }) => `${i.sizes} ${i.purpose}`)
  expect(sizes).toEqual(expect.arrayContaining(['192x192 any', '512x512 any', '512x512 maskable']))
  for (const icon of app.icons) {
    const file = await page.request.get(new URL(icon.src, manifest.url()).href)
    expect(file.headers()['content-type']).toBe('image/png')
  }
})

test('the worker keeps the app shell only, never an answer of the service', async ({
  page,
  server,
  context,
}) => {
  await page.goto(server.whatsappLink('biz_a'))
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية', exact: true })).toBeVisible()
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope)
  expect(scope).toBe(`${server.url}/`)
  // A second load goes through the worker, which keeps what it serves.
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية', exact: true })).toBeVisible()
  const kept = await page.evaluate(async () => {
    const paths: string[] = []
    for (const name of await caches.keys())
      for (const request of await (await caches.open(name)).keys())
        paths.push(new URL(request.url).pathname)
    return paths
  })
  expect(kept).toContain('/')
  expect(kept.some((p) => p.endsWith('.js'))).toBe(true)
  expect(kept.filter((p) => /^\/(partner\/v1|app|admin)\b/.test(p))).toEqual([])

  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('#root')).not.toBeEmpty()
  await context.setOffline(false)
})
