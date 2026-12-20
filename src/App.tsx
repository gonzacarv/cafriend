import { useState } from 'react'
import { EspressoView } from './features/espresso/EspressoView'
import { V60View } from './features/v60/V60View'
import { SettingsView } from './features/settings/SettingsView'
import { MachineView } from './features/machine/MachineView'
import { useSync } from './store/useSync'

type Tab = 'espresso' | 'v60' | 'machine' | 'settings'

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'espresso', label: 'Espresso', icon: '☕' },
  { id: 'v60', label: 'V60', icon: '🌀' },
  { id: 'machine', label: 'Cafetera', icon: '📈' },
  { id: 'settings', label: 'Ajustes', icon: '⚙️' },
]

export default function App() {
  const [tab, setTab] = useState<Tab>('espresso')
  // Vive acá y no dentro de Ajustes: el sync tiene que correr aunque el
  // usuario nunca abra esa pestaña.
  const sync = useSync()

  return (
    <div className="app">
      {/* Ajustes es una columna de formularios: estirada a todo el ancho de
          una pantalla de PC se vuelve incómoda de leer. */}
      <main className={`app__body${tab === 'settings' ? ' app__body--narrow' : ''}`}>
        {tab === 'espresso' && <EspressoView />}
        {tab === 'v60' && <V60View />}
        {tab === 'machine' && <MachineView sync={sync} />}
        {tab === 'settings' && <SettingsView sync={sync} />}
      </main>

      <nav className="nav">
        {/* Solo en escritorio, donde la barra pasa a ser una columna lateral:
            en el teléfono rompería la grilla de pestañas y no haría falta. */}
        <div className="nav__brand">
          <span className="nav__brand-icon">☕</span> CaFriend
        </div>
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className="nav__item"
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => setTab(t.id)}
          >
            <span className="nav__icon">{t.icon}</span>
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  )
}
