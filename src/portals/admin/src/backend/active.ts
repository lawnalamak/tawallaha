/**
 * The backend of this build. It is the real server unless vite.config.ts swaps this file for
 * `demo.ts`, which it does only for the demo modes. A plain import, so any TypeScript setup
 * that reaches this folder (the repository root's too) can follow it.
 */
export { createBackend } from './server.js'
