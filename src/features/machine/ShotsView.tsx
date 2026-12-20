import { useMemo, useState } from 'react'
import { diagnose } from '../../lib/dialin'
import { relativeTime } from '../../lib/format'
import type { Shot } from '../../lib/gaggimate'
import { useStore } from '../../store/useStore'
import type { GmProfile, ShotNote } from '../../store/schema'
import { ShotDetail } from './ShotDetail'
import { VerdictChip, dayLabel, dec, profileForShot, ratioLabel, timeLabel, useShots } from './shared'

/** Debajo de esto es un flush o un corte a mano: se oculta salvo que se pida. */
const MIN_SHOT_G = 15

export function ShotsView() {
  const { store } = useStore()
  const { data, loading, error, reload, configured } = useShots()
  const [coffeeFilter, setCoffeeFilter] = useState('')
  const [profileFilter, setProfileFilter] = useState('')
  const [showShort, setShowShort] = useState(false)
  const [open, setOpen] = useState<{ shot: Shot; profile: GmProfile | null } | null>(null)

  const notes = useMemo(() => new Map(store.shotNotes.map((n) => [n.id, n])), [store.shotNotes])
  const coffeeName = useMemo(
    () => new Map(store.coffees.map((c) => [c.id, c.brand + (c.type ? ` · ${c.type}` : '')])),
    [store.coffees],
  )

  const shots = data?.shots ?? []
  const profileNames = useMemo(() => [...new Set(shots.map((s) => s.profileName).filter(Boolean))].sort(), [shots])
  const usedCoffees = useMemo(
    () => [...new Set(store.shotNotes.map((n) => n.coffeeId).filter((x): x is string => !!x))],
    [store.shotNotes],
  )

  const visible = shots.filter((s) => {
    const n = notes.get(s.uid)
    if (!showShort && s.weight < MIN_SHOT_G) return false
    if (profileFilter && s.profileName !== profileFilter) return false
    if (coffeeFilter === 'none' && n?.coffeeId) return false
    if (coffeeFilter && coffeeFilter !== 'none' && n?.coffeeId !== coffeeFilter) return false
    return true
  })

  const groups: { label: string; shots: Shot[] }[] = []
  for (const s of visible) {
    const label = dayLabel(s.at)
    if (groups.at(-1)?.label === label) groups.at(-1)!.shots.push(s)
    else groups.push({ label, shots: [s] })
  }

  if (!configured) {
    return (
      <div className="notice">
        Los shots los copia el servidor de casa desde la cafetera. Conectalo en Ajustes → Sincronización para verlos
        acá.
      </div>
    )
  }

  const m = data?.machine
  return (
    <>
      <div className="machine-status">
        <span className={`machine-status__dot${m?.online ? ' machine-status__dot--on' : ''}`} />
        <span className="machine-status__text">
          {!m
            ? 'Sin datos todavía'
            : m.online
              ? 'Cafetera prendida'
              : `Cafetera apagada${m.error ? ` (${m.error})` : ''}`}
          {m?.checkedAt && ` · revisada ${relativeTime(m.checkedAt)}`}
          {` · ${shots.length} shots copiados`}
        </span>
        <button type="button" className="link-btn" disabled={loading} onClick={() => void reload(true)}>
          {loading ? 'Leyendo…' : 'Leer ahora'}
        </button>
      </div>
      {error && (
        <div className="notice notice--warn" style={{ marginBottom: 12 }}>
          {error} {data ? 'Se muestra lo último que se bajó.' : ''}
        </div>
      )}

      <div className="row filters">
        <select className="select" aria-label="Filtrar por café" value={coffeeFilter} onChange={(e) => setCoffeeFilter(e.target.value)}>
          <option value="">Todos los cafés</option>
          <option value="none">Sin café asignado</option>
          {usedCoffees.map((id) => (
            <option key={id} value={id}>
              {coffeeName.get(id) ?? 'Café borrado'}
            </option>
          ))}
        </select>
        <select className="select" aria-label="Filtrar por perfil" value={profileFilter} onChange={(e) => setProfileFilter(e.target.value)}>
          <option value="">Todos los perfiles</option>
          {profileNames.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>
      <label className="check">
        <input type="checkbox" checked={showShort} onChange={(e) => setShowShort(e.target.checked)} />
        Mostrar flushes y cortes de menos de {MIN_SHOT_G} g
      </label>

      {groups.length === 0 ? (
        <div className="empty">
          <span className="empty__icon">☕</span>
          <div>{shots.length ? 'Ningún shot con ese filtro.' : 'Todavía no se copió ningún shot.'}</div>
        </div>
      ) : (
        groups.map((g) => (
          <div key={g.label}>
            <div className="section-label">{g.label}</div>
            <div className="shot-list">
              {g.shots.map((s) => {
                const profile = profileForShot(s, data?.profiles, store.profiles)
                return (
                  <ShotRow
                    key={s.uid}
                    shot={s}
                    note={notes.get(s.uid)}
                    profile={profile}
                    dose={notes.get(s.uid)?.dose ?? store.settings.espressoDose}
                    coffee={coffeeName.get(notes.get(s.uid)?.coffeeId ?? '')}
                    onOpen={() => setOpen({ shot: s, profile })}
                  />
                )
              })}
            </div>
          </div>
        ))
      )}

      {open && <ShotDetail shot={open.shot} profile={open.profile} onClose={() => setOpen(null)} />}
    </>
  )
}

function ShotRow({
  shot,
  note,
  profile,
  dose,
  coffee,
  onOpen,
}: {
  shot: Shot
  note?: ShotNote
  profile: GmProfile | null
  dose: number
  coffee?: string
  onOpen: () => void
}) {
  const verdict = diagnose(shot, profile, note)
  return (
    <button type="button" className="shot" onClick={onOpen}>
      <span className="shot__time tnum">{timeLabel(shot.at)}</span>
      <span className="shot__main">
        <span className="shot__title">
          {shot.profileName || 'Sin perfil'} · {dec(shot.weight)} g · {ratioLabel(dose, shot.weight)}
        </span>
        <span className="shot__meta">
          {coffee ? (
            <>
              {coffee}
              {note?.grind != null && ` a ${note.grind}`}
            </>
          ) : (
            <span className="shot__ask">¿Qué café?</span>
          )}
          {note?.score ? ` · ${'★'.repeat(note.score)}` : ''}
        </span>
      </span>
      <span className="shot__side">
        <span className="shot__secs tnum">{shot.dripTime != null ? `${dec(shot.dripTime)} s` : `${dec(shot.brewTime)} s`}</span>
        <VerdictChip direction={verdict.direction} />
      </span>
    </button>
  )
}
