import { useEffect, useMemo, useState } from 'react'
import { Sheet } from '../../ui/Sheet'
import { diagnose, grindAt, suggestCoffee } from '../../lib/dialin'
import { fetchShot, type Shot, type ShotDetail as Detail } from '../../lib/gaggimate'
import { timeWindow, weightTarget } from '../../lib/gmprofile'
import { SyncError, getSyncConfig } from '../../lib/sync'
import { useStore } from '../../store/useStore'
import type { GmProfile, Taste } from '../../store/schema'
import { ShotChart } from './ShotChart'
import { VerdictChip, dayLabel, dec, ratioLabel, timeLabel } from './shared'

const TASTES: [Taste, string][] = [
  ['sour', 'Ácido'],
  ['balanced', 'Equilibrado'],
  ['bitter', 'Amargo'],
]

export function ShotDetail({ shot, profile, onClose }: { shot: Shot; profile: GmProfile | null; onClose: () => void }) {
  const { store, actions } = useStore()
  const [detail, setDetail] = useState<Detail | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const cfg = getSyncConfig()
    if (!cfg) return setError('Sin servidor configurado.')
    let alive = true
    fetchShot(cfg, shot.uid)
      .then((d) => alive && setDetail(d))
      .catch((e) => alive && setError(e instanceof SyncError ? e.message : 'No se pudo leer el shot.'))
    return () => {
      alive = false
    }
  }, [shot.uid])

  const saved = store.shotNotes.find((n) => n.id === shot.uid)
  const suggestion = useMemo(
    () => (saved?.coffeeId ? null : suggestCoffee(store.coffees, shot.at)),
    [saved?.coffeeId, store.coffees, shot.at],
  )

  const [coffeeId, setCoffeeId] = useState(saved?.coffeeId ?? suggestion?.coffee.id ?? '')
  const [grind, setGrind] = useState<string>(
    saved?.grind != null ? String(saved.grind) : suggestion?.grind != null ? String(suggestion.grind) : '',
  )
  const [dose, setDose] = useState(String(saved?.dose ?? store.settings.espressoDose))
  const [taste, setTaste] = useState<Taste | undefined>(saved?.taste)
  const [score, setScore] = useState(saved?.score ?? 0)
  const [note, setNote] = useState(saved?.note ?? '')
  const [justSaved, setJustSaved] = useState(false)

  const effective = profile ?? detail?.profile ?? null
  const draftNote = { id: shot.uid, taste, updatedAt: '' }
  const verdict = diagnose(shot, effective, draftNote)
  const doseG = Number(dose.replace(',', '.')) || store.settings.espressoDose
  const span = timeWindow(effective)
  const target = weightTarget(effective)

  const pickCoffee = (id: string) => {
    setCoffeeId(id)
    const coffee = store.coffees.find((c) => c.id === id)
    // La molienda vigente de ese café a la hora del shot, si el campo está vacío o era la del anterior.
    const g = coffee && shot.at ? grindAt(coffee, shot.at) : undefined
    if (g !== undefined) setGrind(String(g))
  }

  const save = () => {
    const g = Number(grind)
    actions.saveShotNote({
      id: shot.uid,
      coffeeId: coffeeId || undefined,
      grind: grind.trim() && Number.isFinite(g) ? Math.round(g) : undefined,
      dose: doseG !== store.settings.espressoDose ? doseG : undefined,
      taste,
      score: score || undefined,
      note: note.trim() || undefined,
    })
    setJustSaved(true)
    setTimeout(() => setJustSaved(false), 2000)
  }

  const active = store.coffees.filter((c) => c.status === 'active' || c.id === coffeeId)

  return (
    <Sheet
      title={`Shot #${shot.id} · ${shot.profileName || 'sin perfil'}`}
      subtitle={`${dayLabel(shot.at)} ${shot.at ? `a las ${timeLabel(shot.at)}` : ''}`}
      onClose={onClose}
    >
      <div className="verdict-card">
        <div className="verdict-card__head">
          <span className="verdict-card__title">{verdict.headline}</span>
          <VerdictChip direction={verdict.direction} />
        </div>
        {verdict.step && <div className="subtitle">Probá {verdict.step} en esa dirección.</div>}
        {verdict.reasons.length > 0 && (
          <ul className="verdict-card__reasons">
            {verdict.reasons.map((r, k) => (
              <li key={k}>{r}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="spec spec--4" style={{ marginTop: 14 }}>
        <div className="spec__cell">
          <div className="spec__label">Desde 1ª gota</div>
          <div className="spec__value tnum">{dec(shot.dripTime)} s</div>
          {span && (
            <div className="spec__hint">
              pide {span.min}–{span.max}
            </div>
          )}
        </div>
        <div className="spec__cell">
          <div className="spec__label">En taza</div>
          <div className="spec__value tnum">{dec(shot.weight)} g</div>
          {target && <div className="spec__hint">corte {dec(target)}</div>}
        </div>
        <div className="spec__cell">
          <div className="spec__label">Ratio</div>
          <div className="spec__value tnum">{ratioLabel(doseG, shot.weight)}</div>
          <div className="spec__hint">{dec(doseG)} g de café</div>
        </div>
        <div className="spec__cell">
          <div className="spec__label">Presión pico</div>
          <div className="spec__value tnum">{dec(shot.pressureMax)}</div>
          <div className="spec__hint">bar</div>
        </div>
      </div>

      <div className="subtitle" style={{ marginTop: 8 }}>
        Bomba {dec(shot.brewTime)} s · primera gota a los {dec(shot.firstDrip)} s · arrancó a {dec(shot.startTemp)} °C
        y {dec(shot.startPressure)} bar
      </div>

      <div className="section-label">Curva</div>
      {detail ? (
        <ShotChart detail={detail} />
      ) : error ? (
        <div className="notice">{error} El resto de la ficha sigue disponible.</div>
      ) : (
        <div className="notice">Cargando el shot…</div>
      )}

      <div className="section-label">Cómo salió</div>
      <div className="field">
        <label className="field__label" htmlFor="shot-coffee">
          Café
        </label>
        <select id="shot-coffee" className="select" value={coffeeId} onChange={(e) => pickCoffee(e.target.value)}>
          <option value="">— Sin asignar —</option>
          {active.map((c) => (
            <option key={c.id} value={c.id}>
              {c.brand}
              {c.type ? ` · ${c.type}` : ''}
            </option>
          ))}
        </select>
        {!saved?.coffeeId && suggestion && (
          <div className="subtitle" style={{ marginTop: 6 }}>
            Sugerido por el ajuste de molienda más cercano: {suggestion.coffee.brand}
            {suggestion.grind !== undefined ? ` a ${suggestion.grind}` : ''}.
          </div>
        )}
      </div>

      <div className="row">
        <div className="field">
          <label className="field__label" htmlFor="shot-grind">
            Molienda
          </label>
          <input
            id="shot-grind"
            className="input tnum"
            inputMode="numeric"
            value={grind}
            placeholder="—"
            onChange={(e) => setGrind(e.target.value.replace(/[^\d]/g, ''))}
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="shot-dose">
            Dosis (g)
          </label>
          <input
            id="shot-dose"
            className="input tnum"
            inputMode="decimal"
            value={dose}
            onChange={(e) => setDose(e.target.value.replace(/[^\d.,]/g, ''))}
          />
        </div>
      </div>

      <div className="field">
        <span className="field__label">Sabor</span>
        <div className="score-row score-row--3" role="group" aria-label="Sabor">
          {TASTES.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="score-row__item"
              aria-pressed={taste === value}
              onClick={() => setTaste(taste === value ? undefined : value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <span className="field__label">Puntaje</span>
        <div className="score-row" role="group" aria-label="Puntaje">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              className="score-row__item"
              aria-label={`${n} de 5`}
              aria-pressed={score === n}
              onClick={() => setScore(score === n ? 0 : n)}
            >
              {n}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <label className="field__label" htmlFor="shot-note">
          Nota
        </label>
        <input
          id="shot-note"
          className="input"
          value={note}
          placeholder="Dulce, cuerpo medio, un poco seco al final"
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      <button type="button" className="btn btn--primary btn--block" onClick={save}>
        {justSaved ? 'Guardado ✓' : 'Guardar'}
      </button>

      {shot.machineNotes && (
        <div className="subtitle" style={{ marginTop: 12 }}>
          Notas cargadas en la máquina:{' '}
          {Object.entries(shot.machineNotes)
            .map(([k, v]) => `${k} ${String(v)}`)
            .join(' · ')}
        </div>
      )}
    </Sheet>
  )
}
