import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** يضع قائمة ملفات البناء في service worker ليعمل التطبيق بلا اتصال من أول زيارة. */
function precache(): Plugin {
  return {
    name: 'personal-precache',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle)
        .filter((name) => name !== 'index.html' && !name.endsWith('.map'))
        // خطوط اللغات الأخرى تُخزَّن عند أول استخدام.
        .filter((name) => !name.endsWith('.woff2') || /(arabic|latin)-wght/.test(name))
        .map((name) => './' + name)
      const version = Object.keys(bundle)
        .join('|')
        .split('')
        .reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0)
      this.emitFile({
        type: 'asset',
        fileName: 'precache.js',
        source: `self.__BUILD__=${JSON.stringify(version.toString(36))};self.__FILES__=${JSON.stringify(files)}\n`,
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
