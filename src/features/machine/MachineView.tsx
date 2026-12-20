import { useState } from 'react'
import type { SyncStatus } from '../../store/useSync'
import { ProfilesView } from './ProfilesView'
import { ShotsView } from './ShotsView'

/**
 * La cafetera (GaggiMate): los shots que copia el servidor y los perfiles,
 * que se editan acá con la máquina apagada y se suben después.
 */
export function MachineView({ sync }: { sync: SyncStatus }) {
  const [section, setSection] = useState<'shots' | 'profiles'>('shots')

  return (
    <>
      <div className="header">
        <div>
          <h1 className="header__title">Cafetera</h1>
          <div className="subtitle">Shots y perfiles de la GaggiMate</div>
        </div>
      </div>

      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          className="tabs__item"
          aria-selected={section === 'shots'}
          onClick={() => setSection('shots')}
        >
          Shots
        </button>
        <button
          type="button"
          role="tab"
          className="tabs__item"
          aria-selected={section === 'profiles'}
          onClick={() => setSection('profiles')}
        >
          Perfiles
        </button>
      </div>

      {section === 'shots' ? <ShotsView /> : <ProfilesView sync={sync} />}
    </>
  )
}
