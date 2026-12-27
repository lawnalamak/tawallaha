import '@fontsource/readex-pro/arabic-400.css'
import '@fontsource/readex-pro/arabic-600.css'
import '@fontsource/readex-pro/latin-400.css'
import '@fontsource/readex-pro/latin-600.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Root } from './app.js'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
