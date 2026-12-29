/*
 * Builds the web app into mobile/www for the Android and iOS projects.
 * `demo` runs on the built-in simulator with made-up data; `live` talks to tawallaha.com.
 */
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const flavor = process.argv[2]
if (flavor !== 'live' && flavor !== 'demo') throw Error('usage: node build-web.mjs live|demo')

const root = fileURLToPath(new URL('../../../../', import.meta.url))
execFileSync(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    'build',
    '-c',
    'src/portals/partner/vite.config.ts',
    '--outDir',
    'mobile/www',
    ...(flavor === 'demo' ? ['--mode', 'simulator'] : []),
  ],
  {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      PARTNER_NATIVE: '1',
      VITE_PARTNER_API: flavor === 'live' ? 'https://tawallaha.com' : '',
    },
  },
)

// Read by the Android build, which refuses to pack the wrong kind.
writeFileSync(new URL('www/build.json', import.meta.url), JSON.stringify({ flavor }))
