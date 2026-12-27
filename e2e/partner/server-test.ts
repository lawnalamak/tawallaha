/** The server build against the local server. Nothing leaves this machine. */
import { expect, test as base } from '@playwright/test'
import { noSideScroll } from './helpers'
import { localServer, type LocalServer } from './local-server'

const WHATSAPP_PAGE = 'https://tawallaha-wa-pilot.lawnalamak.workers.dev/**'

export const test = base.extend<{ server: LocalServer; guard: void }>({
  server: async ({}, use) => {
    const server = await localServer()
    await use(server)
    await server.close()
  },
  guard: [
    async ({ page, context, server }, use) => {
      const outside: string[] = []
      const crashes: string[] = []
      // Nothing may reach the internet: the one known external form post is answered here.
      await context.route(
        (url) => !url.href.startsWith(server.url),
        (route) => (outside.push(route.request().url()), route.abort()),
      )
      await context.route(WHATSAPP_PAGE, (route) =>
        route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<p>أرسلنا رابط الدخول</p>' }),
      )
      context.on('weberror', (e) => crashes.push(e.error().message))
      await use()
      expect(crashes).toEqual([])
      expect(outside).toEqual([])
      if (page.url().startsWith(server.url)) await noSideScroll(page)
    },
    { auto: true },
  ],
})
