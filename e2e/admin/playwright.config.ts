// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
import { defineConfig, devices } from './deps'

const DEMO = 'http://127.0.0.1:4173'
const SERVER = 'http://127.0.0.1:4174'
const LOCAL = 'http://127.0.0.1:4175'
const cwd = '../../src/portals/admin'

export default defineConfig({
  testDir: '.',
  // Not *.spec.ts: the repository root's Playwright collects those from e2e/ with its own settings.
  testMatch: /\.e2e\.ts$/,
  outputDir: '../../src/portals/admin/.e2e-results',
  reporter: 'list',
  workers: 2,
  use: { locale: 'ar-SA' },
  projects: [
    { name: 'desktop', testIgnore: /(server|local)\.e2e/, use: { ...devices['Desktop Chrome'], baseURL: DEMO } },
    { name: 'mobile', testIgnore: /(server|local)\.e2e/, grep: /@mobile/, use: { ...devices['Pixel 7'], baseURL: DEMO } },
    // The real (default) build, with the server faked at the network level.
    { name: 'server-build', testMatch: /server\.e2e/, use: { ...devices['Desktop Chrome'], baseURL: SERVER } },
    // The real build in front of the real server layer, on this machine, with invented records.
    // One worker: its tests change the sources of the one server they share.
    { name: 'local-server', testMatch: /local\.e2e/, workers: 1, use: { ...devices['Desktop Chrome'], baseURL: LOCAL } },
    { name: 'server-mobile', testMatch: /enroll\.server\.e2e/, use: { ...devices['Pixel 7'], baseURL: SERVER } },
  ],
  webServer: [
    { command: 'npm run build:demo && npm run preview:demo -- --host 127.0.0.1 --strictPort --bypass-lock', cwd, url: DEMO, reuseExistingServer: false },
    { command: 'npm run build && npm run preview -- --host 127.0.0.1 --strictPort --bypass-lock', cwd, url: `${SERVER}/admin/`, reuseExistingServer: false },
    { command: 'npx vite build --outDir dist-local && node --import tsx server/test/local-server.ts', cwd, url: `${LOCAL}/admin/`, reuseExistingServer: false },
  ],
})
