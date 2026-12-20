import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { StoreProvider } from './store/useStore'
import App from './App'
import { watchForUpdates } from './lib/pwa'
import './styles.css'

watchForUpdates()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StoreProvider>
      <App />
    </StoreProvider>
  </StrictMode>,
)
