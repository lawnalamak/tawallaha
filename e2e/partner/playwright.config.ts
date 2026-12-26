/** Partner portal browser tests. Separate from the root config so it needs no app server. */
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@playwright/test'

const root = fileURLToPath(new URL('../..', import.meta.url))
const viewport = (width: number, height: number) => ({ viewport: { width, height } })

export default defineConfig({
  testDir: '.',
  testMatch: '*.e2e.ts',
  workers: 2,
  outputDir: '../../test-results/partner',
  use: {
    channel: process.env.PW_CHANNEL || 'chrome',
    baseURL: 'http://127.0.0.1:4340',
    trace: 'retain-on-failure',
  },
  webServer: {
    command:
      'npx vite build --config src/portals/partner/vite.config.ts && npx vite preview --config src/portals/partner/vite.config.ts --host 127.0.0.1 --port 4340 --strictPort',
    cwd: root,
    url: 'http://127.0.0.1:4340',
    reuseExistingServer: false,
  },
  projects: [
    { name: 'desktop', use: viewport(1366, 880) },
    { name: 'mobile', use: { ...viewport(390, 844), hasTouch: true, isMobile: true } },
    { name: 'small-phone', use: { ...viewport(320, 640), hasTouch: true, isMobile: true } },
    { name: 'tablet', use: { ...viewport(820, 1180), hasTouch: true } },
  ],
})
