import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import type { PartnerGateway } from '../../../shared/contracts/partner'
import { App } from './app/App'
import { AppProvider } from './app/context'
import { httpGateway } from './data/http'
import type { SimulatorGateway } from './data/simulator/gateway'
import './styles/base.css'
import './styles/components.css'
import './styles/layout.css'
import './styles/features.css'

// The portal talks to /partner/v1 on its own origin; VITE_PARTNER_API names another one. The
// in-browser simulator exists only in the test mode `--mode simulator`, never in a production build.
async function start() {
  let simulator: SimulatorGateway | null = null
  let gateway: PartnerGateway
  // Tested directly on import.meta.env so other builds do not contain the simulator at all.
  if (import.meta.env.MODE === 'simulator') {
    const { browserStore, SimulatorGateway, STORAGE_KEY } = await import('./data/simulator/gateway')
    const preview = new SimulatorGateway({ store: browserStore(), latency: 120 })
    addEventListener('storage', (e) => e.key === STORAGE_KEY && preview.reload())
    setInterval(() => preview.tick(), 30_000)
    gateway = simulator = preview
  } else {
    gateway = httpGateway(import.meta.env.VITE_PARTNER_API ?? '')
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AppProvider gateway={gateway} simulator={simulator}>
        <App />
      </AppProvider>
    </StrictMode>,
  )
}

void start()
