/** واجهة تطبيق آيفون المضمّنة في محرك WebKit. تُشغَّل من run.sh، وليست محاكي آيفون. */
import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'

const root = fileURLToPath(new URL('../../..', import.meta.url))

export default defineConfig({
  testDir: '.',
  testMatch: 'ios.spec.ts',
  workers: 1,
  timeout: 60_000,
  outputDir: root + '/test-results/ios',
  use: {
    ...devices['iPhone 14'],
    browserName: 'webkit',
    locale: 'ar-SA',
    timezoneId: 'Asia/Riyadh',
    serviceWorkers: 'block',
  },
})
