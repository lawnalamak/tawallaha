import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
// @ts-ignore -- installed by this package; the repository root type-checks this folder without it.
import { viteSingleFile } from 'vite-plugin-singlefile'

/** Labels demo builds in the page itself, so a demo tab can never pass for the real console. */
const demoHtml: Plugin = {
  name: 'demo-html',
  transformIndexHtml: (html) => ({
    html: html.replace('</title>', ' (بيانات تجريبية)</title>'),
    tags: [{ tag: 'meta', attrs: { name: 'claude:search', content: 'Tawallaha admin console prototype with demo data only. Arabic and English operations dashboard: KPIs, live request queue, partners, AI monitoring, finance, support, roles and permissions.' }, injectTo: 'head' }],
  }),
}

/** The single-file preview has no folder beside it, so its icon travels inside the page. */
const inlineIcon: Plugin = {
  name: 'inline-icon',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => html.replace('./src/assets/friend.webp', `data:image/webp;base64,${readFileSync(new URL('./src/assets/friend.webp', import.meta.url), 'base64')}`),
  },
}

// `--mode preview-file` emits one self-contained HTML file for private review.
const isDemo = (mode: string) => mode === 'demo' || mode === 'preview-file'

export default defineConfig(({ mode }) => ({
  // The real console lives under /admin/ on the site's own origin; the demo previews stand alone.
  base: isDemo(mode) ? '/' : '/admin/',
  plugins: [react(), ...(isDemo(mode) ? [demoHtml] : []), ...(mode === 'preview-file' ? [inlineIcon, viteSingleFile()] : [])],
  // Demo code enters the bundle only when a demo mode is asked for by name.
  resolve: { alias: isDemo(mode) ? [{ find: /^\.\/backend\/active\.js$/, replacement: fileURLToPath(new URL('./src/backend/demo.ts', import.meta.url)) }] : [] },
  // `dist` is what gets deployed: no demo mode may ever write there.
  build: { outDir: mode === 'preview-file' ? 'dist-file' : isDemo(mode) ? 'dist-demo' : 'dist' },
  server: { fs: { allow: ['../../..'] } },
}))
