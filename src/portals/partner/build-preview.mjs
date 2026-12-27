/** Builds the portal as one self-contained HTML file for review. Data in it is fictional. */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const out = root + 'dist/partner-portal/'
// A review file has no server behind it, so it is built in the simulator test mode, by name.
execFileSync(
  'npx',
  ['vite', 'build', '--config', 'src/portals/partner/vite.config.ts', '--mode', 'simulator'],
  { cwd: root, stdio: 'inherit', env: { ...process.env, PARTNER_SINGLE_FILE: '1' } },
)

const read = (path) => readFileSync(out + path.replace(/^\.\//, ''), 'utf8')
let html = read('index.html')
// A literal closing tag inside the bundle would end the inline script early.
html = html
  .replace(/<script type="module" crossorigin src="([^"]+)"><\/script>/, '')
  .replace(
    /<link rel="stylesheet" crossorigin href="([^"]+)">/,
    (_, path) => `<style>${read(path)}</style>`,
  )
const script = readFileSync(out + 'index.html', 'utf8').match(
  /<script type="module" crossorigin src="([^"]+)">/,
)[1]
// The page icon references the mascot too, so Vite keeps it as a file; embed the same bytes.
const code = read(script)
  .replace(/<\/script/gi, '<\\/script')
  .replace(/(["'`])(?:\.\/)?(?:assets\/)?(friend-[\w-]+\.webp)\1/g, (_, quote, name) => {
    const bytes = readFileSync(out + 'assets/' + name).toString('base64')
    return `${quote}data:image/webp;base64,${bytes}${quote}`
  })
html = html
  .replace(/<link rel="icon"[^>]*>/, '')
  .replace('</body>', () => `<script type="module">${code}</script></body>`)
writeFileSync(out + 'preview.html', html)
console.log('dist/partner-portal/preview.html', Math.round(html.length / 1024) + ' KB')
