import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/manrope'
import '@fontsource-variable/noto-sans-arabic'
import './styles.css'
import { App } from './App'
import type { Gateway } from './data/gateway'
import { httpGateway } from './data/http'
import { StoreProvider } from './data/store'
import './lib/install'
import { PrefsProvider } from './ui/prefs'

/** بيانات حقيقية دائمًا. المحاكي لا يدخل إلا بناء الاختبار الصريح: `vite build --mode simulator`. */
async function connect(): Promise<Gateway> {
  if (__SIMULATOR__) return (await import('./simulator')).simulatorGateway()
  return httpGateway((import.meta.env.VITE_PERSONAL_API as string | undefined) || '/api/personal')
}

void connect().then((gateway) => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <PrefsProvider>
        <StoreProvider gateway={gateway}>
          <App />
        </StoreProvider>
      </PrefsProvider>
    </StrictMode>,
  )
})

if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
  // عامل نسخة جديدة يسأل الصفحات المفتوحة؛ من لا يجيب شيفرة قديمة فيعيد تحميلها.
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data === 'tw-isolated?') event.ports[0]?.postMessage(true)
  })
  navigator.serviceWorker.startMessages()
  addEventListener('load', () => void navigator.serviceWorker.register('./sw.js').catch(() => {}))
}
