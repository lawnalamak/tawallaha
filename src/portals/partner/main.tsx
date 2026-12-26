import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { AppProvider } from './app/context'
import { httpGateway } from './data/http'
import { browserStore, SimulatorGateway, STORAGE_KEY } from './data/simulator/gateway'
import './styles/base.css'
import './styles/components.css'
import './styles/layout.css'
import './styles/features.css'

// Set VITE_PARTNER_API to the backend origin ("" for same origin) once it exists. Without it the
// portal runs on the clearly labelled in-browser simulator.
const api: string | undefined = import.meta.env.VITE_PARTNER_API
const simulator =
  api === undefined ? new SimulatorGateway({ store: browserStore(), latency: 120 }) : null
const gateway = simulator ?? httpGateway(api)

if (simulator) {
  addEventListener('storage', (e) => e.key === STORAGE_KEY && simulator.reload())
  setInterval(() => simulator.tick(), 30_000)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProvider gateway={gateway} simulator={simulator}>
      <App />
    </AppProvider>
  </StrictMode>,
)
