/** Partner portal browser tests. Separate from the root config so it needs no app server. */
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@playwright/test'

const root = fileURLToPath(new URL('../..', import.meta.url))
const viewport = (width: number, height: number) => ({ viewport: { width, height } })

const config = '--config src/portals/partner/vite.config.ts'
const serve = (out: string, port: number) =>
  `npx vite build ${config}${out} && npx vite preview ${config}${out} --host 127.0.0.1 --port ${port} --strictPort`

export default defineConfig({
  testDir: '.',
  testMatch: '*.e2e.ts',
  workers: 2,
  outputDir: '../../test-results/partner',
  use: {
    channel: process.env.PW_CHANNEL || 'chrome',
    baseURL: 'http://127.0.0.1:4340',
    trace: 'retain-on-failure',
    // Only the installable-app tests run the service worker; elsewhere it would hide requests.
    serviceWorkers: 'block',
  },
  // The simulator test build, asked for by name, and the default build with nothing behind it.
  webServer: [
    {
      command: serve(' --mode simulator', 4340),
      cwd: root,
      url: 'http://127.0.0.1:4340',
      reuseExistingServer: false,
    },
    {
      command: serve(' --outDir ../../../dist/partner-portal-server', 4341),
      cwd: root,
      url: 'http://127.0.0.1:4341',
      reuseExistingServer: false,
    },
  ],
  projects: [
    { name: 'desktop', use: viewport(1366, 880) },
    { name: 'mobile', use: { ...viewport(390, 844), hasTouch: true, isMobile: true } },
    { name: 'small-phone', use: { ...viewport(320, 640), hasTouch: true, isMobile: true } },
    { name: 'tablet', use: { ...viewport(820, 1180), hasTouch: true } },
  ],
})
