import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * يعطي service worker القائمة المغلقة لما يجوز تخزينه: ما يُجلب عند التثبيت ليعمل التطبيق بلا
 * اتصال من أول زيارة، وما يُحفظ عند أول استخدام. الخصوصية والترخيص وعامل الخدمة خارجها.
 */
function precache(): Plugin {
  let publicDir = ''
  return {
    name: 'personal-precache',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      publicDir = config.publicDir
    },
    generateBundle(_, bundle) {
      const built = Object.keys(bundle).filter((name) => name !== 'index.html' && !name.endsWith('.map'))
      const copied = (readdirSync(publicDir, { recursive: true }) as string[])
        .map((name) => name.replaceAll('\\', '/'))
        .filter((name) => statSync(join(publicDir, name)).isFile())
        .sort()
      // أيقونة المتصفح تُخزَّن مسبقًا، والباقي عند أول طلب.
      const icons = copied.filter((name) => /^icons\/(?!favicon).*\.png$/.test(name))
      // خطوط اللغات الأخرى تُخزَّن عند أول استخدام.
      const later = (name: string) => name.endsWith('.woff2') && !/(arabic|latin)-wght/.test(name)
      const files = [
        '',
        'manifest.webmanifest',
        'icons/favicon.png',
        'fonts/readex-ar.woff2',
        'brand/friend.webp',
        ...built.filter((name) => !later(name)),
      ].map((name) => './' + name)
      const lazy = [...built.filter(later), ...icons].map((name) => './' + name)

      const hash = createHash('sha256')
      for (const name of Object.keys(bundle).sort()) {
        const item = bundle[name]
        hash.update(name).update(item.type === 'chunk' ? item.code : item.source)
      }
      for (const name of copied) hash.update(name).update(readFileSync(join(publicDir, name)))
      this.emitFile({
        type: 'asset',
        fileName: 'precache.js',
        source:
          `self.__BUILD__=${JSON.stringify(hash.digest('hex').slice(0, 12))};` +
          `self.__FILES__=${JSON.stringify(files)};self.__LAZY__=${JSON.stringify(lazy)}\n`,
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  // `--mode simulator`: بناء اختبار بخادم محاكى، بمخرج مستقل لا يُنشر. ما عداه بيانات حقيقية.
  const simulator = mode === 'simulator'
  return {
    root: fileURLToPath(new URL('.', import.meta.url)),
    base: './',
    plugins: [react(), precache()],
    define: { __SIMULATOR__: JSON.stringify(simulator) },
    build: {
      outDir: simulator ? '../../../dist/personal-simulator' : 'dist',
      emptyOutDir: true,
    },
    server: { host: '127.0.0.1', port: 4320, strictPort: true },
    preview: { host: '127.0.0.1', port: 4321, strictPort: true },
  }
})
