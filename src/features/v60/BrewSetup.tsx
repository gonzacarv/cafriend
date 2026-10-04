import { useMemo, useState } from 'react'
import { Sheet } from '../../ui/Sheet'
import { grams, mmss } from '../../lib/format'
import { flagEmoji } from '../../lib/flags'
import { resolveSpec, resolveSteps, totalDurationSec, type BasisMode } from '../../lib/scaling'
import { useStore } from '../../store/useStore'
import { MAX_RATIO, MIN_RATIO, type Recipe } from '../../store/schema'

const MODES: { id: BasisMode; label: string; unit: string; hint: string }[] = [
  { id: 'cup', label: 'En taza', unit: 'ml', hint: 'lo que querés tomar' },
  { id: 'water', label: 'Agua total', unit: 'ml', hint: 'lo que vierte la balanza' },
  { id: 'dose', label: 'Café', unit: 'g', hint: 'lo que tenés molido' },
]

/**
 * Elegida la receta, define el tamaño del brew desde cualquiera de las tres
 * magnitudes y muestra el plan resuelto antes de arrancar.
 */
export function BrewSetup({
  recipe,
  onStart,
  onClose,
}: {
  recipe: Recipe
  onStart: (dose: number, totalWater: number, ratio: number, coffeeId?: string) => void
  onClose: () => void
}) {
  const { store } = useStore()
  const absorption = store.settings.absorptionMlPerG
  const [mode, setMode] = useState<BasisMode>('cup')
  const [value, setValue] = useState(250)
  const [coffeeId, setCoffeeId] = useState<string>('')
  const [ratio, setRatio] = useState(recipe.ratio)

  // La receta define una técnica, no una fuerza: el ratio es del café y del
  // gusto. Se resuelve todo contra el ratio elegido, no contra el de la receta.
  const effective: Recipe = useMemo(() => ({ ...recipe, ratio }), [recipe, ratio])
  const spec = resolveSpec(effective, mode, value, absorption)
  const steps = resolveSteps(effective, spec.totalWater)
  const activeCoffees = store.coffees.filter((c) => c.status === 'active')
  const unit = MODES.find((m) => m.id === mode)!.unit
  const coffee = store.coffees.find((c) => c.id === coffeeId)

  /** Elegir un café trae su ratio preferido; si no tiene, manda la receta. */
  const pickCoffee = (id: string) => {
    setCoffeeId(id)
    const picked = store.coffees.find((c) => c.id === id)
    setRatio(picked?.filterRatio ?? recipe.ratio)
  }

  const bumpRatio = (delta: number) =>
    setRatio((r) => Math.min(MAX_RATIO, Math.max(MIN_RATIO, Math.round((r + delta) * 10) / 10)))

  const bump = (delta: number) => setValue((v) => Math.max(1, Math.round((v + delta) * 10) / 10))

  return (
    <Sheet title={recipe.name} subtitle={`${mmss(totalDurationSec(recipe))} de brew`} onClose={onClose}>
      <div className="section-label" style={{ marginTop: 4 }}>
        Ratio
      </div>
      <div className="ratio-row">
        <button type="button" className="btn btn--icon" aria-label="Menos ratio" onClick={() => bumpRatio(-0.5)}>
          −
        </button>
        <div className="ratio-row__value">
          <span className="tnum">1:{Number(ratio.toFixed(1))}</span>
          <div className="spec__label">{ratio < 15 ? 'más intenso' : ratio > 16 ? 'más liviano' : 'equilibrado'}</div>
        </div>
        <button type="button" className="btn btn--icon" aria-label="Más ratio" onClick={() => bumpRatio(0.5)}>
          +
        </button>
      </div>
      {ratio !== recipe.ratio && (
        <div className="subtitle" style={{ marginTop: 6 }}>
          La receta propone 1:{recipe.ratio}
          {coffee?.filterRatio !== undefined && ` · ${coffee.brand} prefiere 1:${coffee.filterRatio}`}.{' '}
          <button
            type="button"
            className="link-btn"
            onClick={() => setRatio(coffee?.filterRatio ?? recipe.ratio)}
          >
            Volver
          </button>
        </div>
      )}

      <div className="section-label">
        Elegí el tamaño por…
      </div>
      <div className="tabs" role="tablist">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            className="tabs__item"
            aria-selected={mode === m.id}
            onClick={() => {
              // Al cambiar de modo, arrastramos la magnitud equivalente para
              // que el número no salte a algo sin sentido.
              setValue(m.id === 'dose' ? spec.dose : m.id === 'water' ? spec.totalWater : spec.cupYield)
              setMode(m.id)
            }}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="stepper" style={{ margin: '6px 0 2px' }}>
        <button type="button" className="stepper__btn" aria-label="Menos" onClick={() => bump(mode === 'dose' ? -0.5 : -10)}>
          −
        </button>
        <div style={{ textAlign: 'center', minWidth: 132 }}>
          <input
            className="stepper__value tnum"
            style={{ width: 132, fontSize: 44 }}
            type="number"
            inputMode="decimal"
            value={value}
            aria-label="Cantidad"
            onChange={(e) => setValue(Math.max(0, Number(e.target.value)))}
          />
          <div className="spec__label">{unit}</div>
        </div>
        <button type="button" className="stepper__btn" aria-label="Más" onClick={() => bump(mode === 'dose' ? 0.5 : 10)}>
          +
        </button>
      </div>

      <div className="spec" style={{ marginTop: 18 }}>
        <div className={`spec__cell${mode === 'dose' ? ' spec__cell--active' : ''}`}>
          <div className="spec__value tnum">{grams(spec.dose)}</div>
          <div className="spec__label">g de café</div>
        </div>
        <div className={`spec__cell${mode === 'water' ? ' spec__cell--active' : ''}`}>
          <div className="spec__value tnum">{spec.totalWater}</div>
          <div className="spec__label">ml de agua</div>
        </div>
        <div className={`spec__cell${mode === 'cup' ? ' spec__cell--active' : ''}`}>
          <div className="spec__value tnum">{spec.cupYield}</div>
          <div className="spec__label">ml en taza</div>
        </div>
      </div>
      <div className="subtitle" style={{ marginTop: 8 }}>
        El lecho retiene ~{absorption} ml por gramo, por eso en la taza caen {spec.totalWater - spec.cupYield} ml
        menos que el agua vertida. Durante el brew los objetivos son los de la <strong>balanza</strong>.
      </div>

      {activeCoffees.length > 0 && (
        <label className="field" style={{ marginTop: 18 }}>
          <span className="field__label">Café (opcional)</span>
          <select className="select" value={coffeeId} onChange={(e) => pickCoffee(e.target.value)}>
            <option value="">Sin especificar</option>
            {activeCoffees.map((c) => (
              <option key={c.id} value={c.id}>
                {flagEmoji(c.countryCode)} {c.brand} {c.type}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="section-label">Plan</div>
      <div className="plan-wrap">
      <table className="plan">
        <thead>
          <tr>
            <th>Paso</th>
            <th>Verté</th>
            <th>Esperá</th>
            <th>Balanza</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((s) => (
            <tr key={s.step.id}>
              <td>
                {s.step.label}
                <div className="plan__dim" style={{ fontSize: 12 }}>
                  desde {mmss(s.startSec)}
                </div>
              </td>
              <td className="plan__dim tnum">
                {s.targetWater === null ? '—' : mmss(s.pourEndSec - s.startSec)}
              </td>
              <td className="plan__dim tnum">
                {s.step.kind === 'drawdown'
                  ? mmss(s.durationSec)
                  : s.waitSec > 0
                    ? mmss(s.waitSec)
                    : '—'}
              </td>
              <td className="tnum">
                {s.targetWater === null ? <span className="plan__dim">—</span> : `${s.targetWater} g`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <div className="subtitle" style={{ marginTop: 8 }}>
        A {recipe.flowRate} g/s. En los tramos de espera no viertas: dejá que el lecho drene hasta quedar
        casi seco antes del vertido siguiente.
      </div>

      <button
        type="button"
        className="btn btn--primary btn--block btn--lg"
        style={{ marginTop: 20 }}
        disabled={spec.dose <= 0}
        onClick={() => onStart(spec.dose, spec.totalWater, ratio, coffeeId || undefined)}
      >
        ▶ Iniciar
      </button>
    </Sheet>
  )
}
