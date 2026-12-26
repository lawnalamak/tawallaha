import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/manrope'
import '@fontsource-variable/noto-sans-arabic'
import './styles.css'
import { App } from './App'
import { demoGateway } from './data/demo'
import type { Gateway } from './data/gateway'
import { httpGateway } from './data/http'
import { idb } from './data/idb'
import { StoreProvider } from './data/store'
import './lib/install'
import { PrefsProvider } from './ui/prefs'

const api = import.meta.env.VITE_PERSONAL_API as string | undefined
const gateway: Gateway = api
  ? httpGateway(api)
  : demoGateway(idb, { arabic: () => document.documentElement.lang === 'ar' })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PrefsProvider>
      <StoreProvider gateway={gateway}>
        <App />
      </StoreProvider>
    </PrefsProvider>
  </StrictMode>,
)

if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
  addEventListener('load', () => void navigator.serviceWorker.register('./sw.js').catch(() => {}))
}
