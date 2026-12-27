/** اختبارات تطبيق الأفراد وحده: npx playwright test -c e2e/personal/playwright.config.ts */
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@playwright/test'

const root = fileURLToPath(new URL('../..', import.meta.url))
const app = 'src/portals/personal/vite.config.ts'
const serverBuild = root + 'dist/personal-e2e-server'

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.pw.ts',
  workers: 2,
  outputDir: root + '/test-results/personal',
  use: {
    channel: process.env.PW_CHANNEL || 'chrome',
    baseURL: 'http://127.0.0.1:4321',
    locale: 'ar-SA',
    timezoneId: 'Asia/Riyadh',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  },
  // الأولى بناء المحاكي الصريح. الثانية بناء الإنتاج كما هو (دون متغيرات)،
  // ويقوم مقام الخادم فيها اعتراض الطلبات داخل server.pw.ts.
  webServer: [
    {
      command: `npx vite build --mode simulator -c ${app} && npx vite preview --mode simulator -c ${app}`,
      cwd: root,
      url: 'http://127.0.0.1:4321',
      reuseExistingServer: false,
    },
    {
      command: `npx vite build -c ${app} --outDir "${serverBuild}" && npx vite preview -c ${app} --outDir "${serverBuild}" --port 4322`,
      cwd: root,
      env: { VITE_PERSONAL_API: '' },
      url: 'http://127.0.0.1:4322',
      reuseExistingServer: false,
    },
  ],
  projects: [
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
    { name: 'desktop', use: { viewport: { width: 1366, height: 880 } } },
  ],
})
