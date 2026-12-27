/** Standalone build of the partner portal; does not touch the app's own vite.config.ts. */
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const root = fileURLToPath(new URL('.', import.meta.url))
export default defineConfig({
  root,
  base: './',
  publicDir: false,
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL('../../../dist/partner-portal', import.meta.url)),
    emptyOutDir: true,
    assetsInlineLimit: process.env.PARTNER_SINGLE_FILE ? 10_000_000 : 4096,
    rollupOptions: { output: { inlineDynamicImports: !!process.env.PARTNER_SINGLE_FILE } },
  },
})
