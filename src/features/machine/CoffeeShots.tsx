import { useMemo } from 'react'
import { diagnose } from '../../lib/dialin'
import { cachedShots } from '../../lib/gaggimate'
import { formatDateTime } from '../../lib/format'
import { useStore } from '../../store/useStore'
import type { Coffee } from '../../store/schema'
import { VerdictChip, dec, profileForShot } from './shared'

/**
 * Los shots que se le asignaron a este café en Cafetera → Shots. Usa la lista
 * que ya se bajó (sin pedirla de nuevo): la ficha del café se abre también
 * sin conexión.
 */
export function CoffeeShots({ coffee }: { coffee: Coffee }) {
  const { store } = useStore()
  const rows = useMemo(() => {
    const data = cachedShots()
    if (!data) return []
    const notes = new Map(store.shotNotes.filter((n) => n.coffeeId === coffee.id).map((n) => [n.id, n]))
    return data.shots
      .filter((s) => notes.has(s.uid))
      .map((s) => ({ shot: s, note: notes.get(s.uid)!, profile: profileForShot(s, data.profiles, store.profiles) }))
  }, [coffee.id, store.shotNotes, store.profiles])

  if (!rows.length) return null
  return (
    <>
      <div className="section-label">Shots ({rows.length})</div>
      <div>
        {rows.map(({ shot, note, profile }) => (
          <div key={shot.uid} className="history__item">
            <span className="history__value tnum">{note.grind ?? '—'}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span className="history__when">{shot.at ? formatDateTime(shot.at) : `#${shot.id}`}</span>
              <span className="subtitle" style={{ display: 'block' }}>
                {shot.profileName} · {dec(shot.dripTime)} s · {dec(shot.weight)} g
                {note.score ? ` · ${'★'.repeat(note.score)}` : ''}
                {note.note ? ` · ${note.note}` : ''}
              </span>
            </span>
            <VerdictChip direction={diagnose(shot, profile, note).direction} />
          </div>
        ))}
      </div>
    </>
  )
}
