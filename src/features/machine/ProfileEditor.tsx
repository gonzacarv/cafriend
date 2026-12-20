import { useState } from 'react'
import { Sheet } from '../../ui/Sheet'
import {
  PUMP_MODES,
  RAMPS,
  STOPS,
  newPhase,
  nonAscii,
  pumpMode,
  totalDuration,
  withPumpMode,
  type PumpMode,
} from '../../lib/gmprofile'
import { newId, type GmPhase, type GmProfile, type GmTarget, type MachineProfile } from '../../store/schema'
import { ProfileChart } from './ProfileChart'
import { dec } from './shared'

/** Lee un número de un input aceptando coma decimal; vacío o basura → fallback. */
const toNum = (text: string, fallback = 0) => {
  const n = Number(text.replace(',', '.'))
  return Number.isFinite(n) ? n : fallback
}

export function ProfileEditor({
  record,
  onSave,
  onDuplicate,
  onArchive,
  onClose,
}: {
  record: MachineProfile
  onSave: (profile: GmProfile) => void
  onDuplicate?: () => void
  onArchive?: () => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState<GmProfile>(record.profile)
  const [phaseIdx, setPhaseIdx] = useState(0)
  // Las fases no tienen id y sus inputs numéricos no son controlados (para
  // aceptar "9," a mitad de escribir): sin una key estable, reordenar dejaría
  // los valores viejos en el lugar de la fase que se movió.
  const [keys, setKeys] = useState<string[]>(() => record.profile.phases.map(() => newId()))
  const [confirmArchive, setConfirmArchive] = useState(false)
  const dirty = JSON.stringify(draft) !== JSON.stringify(record.profile)
  const badText = nonAscii(draft)

  const patch = (p: Partial<GmProfile>) => setDraft((d) => ({ ...d, ...p }))
  const patchPhase = (i: number, fn: (f: GmPhase) => GmPhase) =>
    setDraft((d) => ({ ...d, phases: d.phases.map((f, k) => (k === i ? fn(f) : f)) }))
  const swap = <T,>(xs: T[], i: number, j: number) => {
    const out = [...xs]
    ;[out[i], out[j]] = [out[j], out[i]]
    return out
  }
  const movePhase = (i: number, delta: number) => {
    const j = i + delta
    if (j < 0 || j >= draft.phases.length) return
    setDraft((d) => ({ ...d, phases: swap(d.phases, i, j) }))
    setKeys((k) => swap(k, i, j))
    setPhaseIdx(j)
  }
  const removePhase = (i: number) => {
    if (draft.phases.length <= 1) return
    setDraft((d) => ({ ...d, phases: d.phases.filter((_, k) => k !== i) }))
    setKeys((k) => k.filter((_, j) => j !== i))
    setPhaseIdx((p) => Math.max(0, Math.min(p, draft.phases.length - 2)))
  }
  const insertPhase = (at: number, phase: GmPhase) => {
    setDraft((d) => ({ ...d, phases: [...d.phases.slice(0, at), phase, ...d.phases.slice(at)] }))
    setKeys((k) => [...k.slice(0, at), newId(), ...k.slice(at)])
    setPhaseIdx(at)
  }

  const download = () => {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${draft.label.replace(/[^\w.-]+/g, '-').toLowerCase() || 'perfil'}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  return (
    <Sheet
      title={record.profile.label || 'Perfil'}
      subtitle={
        record.machineId
          ? `En la cafetera como ${record.machineId} · ${draft.phases.length} fases · hasta ${dec(totalDuration(draft), 0)} s`
          : 'Todavía no se subió a la cafetera'
      }
      onClose={onClose}
    >
      <div className="field">
        <label className="field__label" htmlFor="pf-label">
          Título
        </label>
        <input id="pf-label" className="input" value={draft.label} onChange={(e) => patch({ label: e.target.value })} />
      </div>
      {badText.length > 0 && (
        <div className="issues issues--warn">
          La pantalla de la cafetera no tiene tildes ni ñ: {badText.map((s) => `«${s}»`).join(', ')} se va a ver mal.
        </div>
      )}

      <div className="field">
        <label className="field__label" htmlFor="pf-desc">
          Descripción
        </label>
        <input
          id="pf-desc"
          className="input"
          value={draft.description}
          placeholder="Claros - Gruesa - 15-20 s - 1:2.5"
          onChange={(e) => patch({ description: e.target.value })}
        />
        <div className="subtitle" style={{ marginTop: 6 }}>
          Tueste - Molienda - Tiempo - Ratio. El tiempo («15-20 s», desde la primera gota) es contra lo que se juzga
          cada shot. No se ve en la pantalla de la cafetera, así que puede llevar tildes.
        </div>
      </div>

      <div className="row">
        <div className="field">
          <label className="field__label" htmlFor="pf-temp">
            Temperatura (°C)
          </label>
          <input
            id="pf-temp"
            className="input tnum"
            inputMode="decimal"
            defaultValue={draft.temperature}
            onChange={(e) => patch({ temperature: toNum(e.target.value, draft.temperature) })}
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="pf-type">
            Tipo
          </label>
          <select
            id="pf-type"
            className="select"
            value={draft.type}
            onChange={(e) => patch({ type: e.target.value === 'standard' ? 'standard' : 'pro' })}
          >
            <option value="pro">Pro</option>
            <option value="standard">Standard</option>
          </select>
        </div>
      </div>

      <label className="check">
        <input type="checkbox" checked={draft.utility} onChange={(e) => patch({ utility: e.target.checked })} />
        Utilitario (limpieza, backflush: la cafetera lo muestra aparte y no se diagnostica)
      </label>

      <div className="section-label">Curva</div>
      <ProfileChart profile={draft} highlight={phaseIdx} />

      <div className="section-label">Fases ({draft.phases.length})</div>
      {draft.phases.map((f, i) => (
        <PhaseEditor
          key={keys[i] ?? i}
          phase={f}
          index={i}
          count={draft.phases.length}
          active={i === phaseIdx}
          onFocus={() => setPhaseIdx(i)}
          onChange={(fn) => patchPhase(i, fn)}
          onMove={(d) => movePhase(i, d)}
          onDuplicate={() => insertPhase(i + 1, structuredClone(f))}
          onRemove={() => removePhase(i)}
        />
      ))}
      <div className="row" style={{ marginBottom: 18 }}>
        <button
          type="button"
          className="btn"
          onClick={() => insertPhase(draft.phases.length, newPhase('preinfusion'))}
        >
          + Preinfusión
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => insertPhase(draft.phases.length, newPhase('brew'))}
        >
          + Extracción
        </button>
      </div>

      <button
        type="button"
        className="btn btn--primary btn--block"
        disabled={!dirty || !draft.label.trim()}
        onClick={() => {
          onSave(draft)
          onClose()
        }}
      >
        {dirty ? 'Guardar' : 'Sin cambios'}
      </button>
      <div className="subtitle" style={{ margin: '8px 0 14px' }}>
        Se guarda en la app y en el servidor. A la cafetera llega cuando sincronices.
      </div>

      <div className="row">
        {onDuplicate && (
          <button type="button" className="btn" onClick={onDuplicate}>
            Duplicar
          </button>
        )}
        <button type="button" className="btn" onClick={download}>
          Descargar JSON
        </button>
      </div>
      {onArchive && (
        <button
          type="button"
          className="btn btn--block btn--danger btn--ghost"
          style={{ marginTop: 10 }}
          onClick={() => {
            if (!confirmArchive) return setConfirmArchive(true)
            onArchive()
            onClose()
          }}
        >
          {confirmArchive
            ? 'Tocá de nuevo: se archiva y al sincronizar se borra de la cafetera'
            : 'Archivar perfil'}
        </button>
      )}
    </Sheet>
  )
}

function PhaseEditor({
  phase: f,
  index,
  count,
  active,
  onFocus,
  onChange,
  onMove,
  onDuplicate,
  onRemove,
}: {
  phase: GmPhase
  index: number
  count: number
  active: boolean
  onFocus: () => void
  onChange: (fn: (f: GmPhase) => GmPhase) => void
  onMove: (delta: number) => void
  onDuplicate: () => void
  onRemove: () => void
}) {
  const mode = pumpMode(f)
  const pu = typeof f.pump === 'number' ? null : f.pump
  const byPressure = mode === 'pressure' || mode === 'mpressure'
  const held = mode === 'mpressure' || mode === 'mflow'
  const setPump = (field: 'pressure' | 'flow', value: number) =>
    onChange((p) => (typeof p.pump === 'number' ? p : { ...p, pump: { ...p.pump, [field]: value } }))
  const setTargets = (targets: GmTarget[]) =>
    onChange((p) => {
      const { targets: _old, ...rest } = p
      return targets.length ? { ...rest, targets } : rest
    })
  const targets = f.targets ?? []

  return (
    <div className={`step-edit${active ? ' step-edit--active' : ''}`} onFocusCapture={onFocus} onPointerDown={onFocus}>
      <div className="step-edit__head">
        <span className="tnum subtitle">{index + 1}</span>
        <input
          className="input"
          aria-label={`Nombre de la fase ${index + 1}`}
          value={f.name}
          onChange={(e) => onChange((p) => ({ ...p, name: e.target.value }))}
        />
        <button type="button" className="btn btn--ghost btn--icon" aria-label="Subir fase" disabled={index === 0} onClick={() => onMove(-1)}>
          ↑
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--icon"
          aria-label="Bajar fase"
          disabled={index === count - 1}
          onClick={() => onMove(1)}
        >
          ↓
        </button>
        <button type="button" className="btn btn--ghost btn--icon" aria-label="Duplicar fase" onClick={onDuplicate}>
          ⧉
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--icon"
          aria-label="Borrar fase"
          disabled={count <= 1}
          onClick={onRemove}
        >
          ✕
        </button>
      </div>

      <div className="step-edit__grid">
        <label>
          <span className="field__label">Tipo</span>
          <select
            className="select"
            value={f.phase}
            onChange={(e) => onChange((p) => ({ ...p, phase: e.target.value === 'preinfusion' ? 'preinfusion' : 'brew' }))}
          >
            <option value="preinfusion">Preinfusión</option>
            <option value="brew">Extracción</option>
          </select>
        </label>
        <label>
          <span className="field__label">Duración (s)</span>
          <input
            className="input tnum"
            inputMode="decimal"
            defaultValue={f.duration}
            onChange={(e) => onChange((p) => ({ ...p, duration: Math.max(0, toNum(e.target.value, p.duration)) }))}
          />
        </label>
        <label>
          <span className="field__label">Válvula</span>
          <select
            className="select"
            value={f.valve}
            onChange={(e) => onChange((p) => ({ ...p, valve: e.target.value === '0' ? 0 : 1 }))}
          >
            <option value={1}>Abierta</option>
            <option value={0}>Cerrada</option>
          </select>
        </label>
      </div>

      <div className="step-edit__grid">
        <label>
          <span className="field__label">Bomba</span>
          <select
            className="select"
            value={mode}
            onChange={(e) => onChange((p) => withPumpMode(p, e.target.value as PumpMode))}
          >
            {PUMP_MODES.map(([m, label]) => (
              <option key={m} value={m}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {mode === 'power' && (
          <label>
            <span className="field__label">Potencia (%)</span>
            <input
              className="input tnum"
              inputMode="numeric"
              defaultValue={typeof f.pump === 'number' ? f.pump : 60}
              onChange={(e) =>
                onChange((p) => ({ ...p, pump: Math.max(1, Math.min(100, Math.round(toNum(e.target.value, 60)))) }))
              }
            />
          </label>
        )}
        {pu && (
          <>
            <label>
              <span className="field__label">{byPressure ? 'Presión (bar)' : 'Flujo (ml/s)'}</span>
              <input
                key={`${mode}-target`}
                className="input tnum"
                inputMode="decimal"
                disabled={held}
                placeholder={held ? 'la anterior' : undefined}
                defaultValue={held ? '' : byPressure ? pu.pressure : pu.flow}
                onChange={(e) => setPump(byPressure ? 'pressure' : 'flow', Math.max(0, toNum(e.target.value)))}
              />
            </label>
            <label>
              <span className="field__label">Tope ({byPressure ? 'ml/s' : 'bar'})</span>
              <input
                key={`${mode}-limit`}
                className="input tnum"
                inputMode="decimal"
                placeholder="sin tope"
                defaultValue={Math.max(0, byPressure ? pu.flow : pu.pressure) || ''}
                onChange={(e) => setPump(byPressure ? 'flow' : 'pressure', Math.max(0, toNum(e.target.value)))}
              />
            </label>
          </>
        )}
      </div>

      <div className="step-edit__grid">
        <label>
          <span className="field__label">Rampa</span>
          <select
            className="select"
            value={f.transition.type}
            onChange={(e) =>
              onChange((p) => ({ ...p, transition: { ...p.transition, type: e.target.value as GmPhase['transition']['type'] } }))
            }
          >
            {RAMPS.map(([t, label]) => (
              <option key={t} value={t}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="field__label">Rampa (s)</span>
          <input
            className="input tnum"
            inputMode="decimal"
            disabled={f.transition.type === 'instant'}
            defaultValue={f.transition.duration}
            onChange={(e) =>
              onChange((p) => ({ ...p, transition: { ...p.transition, duration: Math.max(0, toNum(e.target.value)) } }))
            }
          />
        </label>
        <label>
          <span className="field__label">Temp. (°C)</span>
          <input
            className="input tnum"
            inputMode="decimal"
            placeholder="del perfil"
            defaultValue={f.temperature || ''}
            onChange={(e) => onChange((p) => ({ ...p, temperature: Math.max(0, toNum(e.target.value)) }))}
          />
        </label>
      </div>
      <label className="check check--small">
        <input
          type="checkbox"
          checked={f.transition.adaptive}
          onChange={(e) => onChange((p) => ({ ...p, transition: { ...p.transition, adaptive: e.target.checked } }))}
        />
        Rampa adaptativa (arranca desde el valor real, no desde el objetivo anterior)
      </label>

      <span className="field__label" style={{ marginTop: 8 }}>
        Cortes {targets.length ? '' : `(sin cortes: dura ${dec(f.duration)} s)`}
      </span>
      {targets.map((t, k) => {
        const key = `${t.type}:${t.operator}`
        const unit = STOPS.find(([s]) => s === key)?.[2] ?? ''
        return (
          <div key={k} className="stop-row">
            <select
              className="select"
              value={key}
              onChange={(e) => {
                const [type, operator] = e.target.value.split(':') as [GmTarget['type'], GmTarget['operator']]
                setTargets(targets.map((x, j) => (j === k ? { ...x, type, operator } : x)))
              }}
            >
              {STOPS.map(([s, label]) => (
                <option key={s} value={s}>
                  {label}
                </option>
              ))}
            </select>
            <input
              className="input tnum"
              inputMode="decimal"
              aria-label={`Valor del corte ${k + 1}`}
              defaultValue={t.value}
              onChange={(e) => setTargets(targets.map((x, j) => (j === k ? { ...x, value: toNum(e.target.value) } : x)))}
            />
            <span className="subtitle">{unit}</span>
            <button
              type="button"
              className="btn btn--ghost btn--icon"
              aria-label="Quitar corte"
              onClick={() => setTargets(targets.filter((_, j) => j !== k))}
            >
              ✕
            </button>
          </div>
        )
      })}
      <button
        type="button"
        className="link-btn"
        onClick={() => setTargets([...targets, { type: 'volumetric', operator: 'gte', value: 36 }])}
      >
        + Agregar corte
      </button>
    </div>
  )
}
