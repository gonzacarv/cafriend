/**
 * Perfiles de la GaggiMate: lectura, edición y curva objetivo.
 *
 * Se trabaja directo sobre la forma JSON del firmware (`GmProfile`), la misma
 * que se guarda en el store y se sube a la máquina. Los modos de bomba no
 * existen como campo: se deducen de `pump`, y cambiar de modo es reescribir
 * `pump` (ver docs/gaggimate.md).
 */
import type { GmPhase, GmProfile, GmTarget, GmTargetType, GmTransitionType } from '../store/schema'

export type PumpMode = 'off' | 'power' | 'pressure' | 'flow' | 'mpressure' | 'mflow'

export const PUMP_MODES: [PumpMode, string][] = [
  ['pressure', 'Presión'],
  ['flow', 'Flujo'],
  ['mpressure', 'Mantener presión'],
  ['mflow', 'Mantener flujo'],
  ['power', 'Potencia'],
  ['off', 'Apagada'],
]

export const RAMPS: [GmTransitionType, string][] = [
  ['instant', 'Instantánea'],
  ['linear', 'Lineal'],
  ['ease-in', 'Ease in'],
  ['ease-out', 'Ease out'],
  ['ease-in-out', 'Ease in-out'],
]

/** Cortes de fase que ofrece el editor, como `tipo:operador`. */
export const STOPS: [string, string, string][] = [
  ['volumetric:gte', 'Peso en taza ≥', 'g'],
  ['pumped:gte', 'Agua bombeada ≥', 'ml'],
  ['pressure:gte', 'Presión ≥', 'bar'],
  ['pressure:lte', 'Presión ≤', 'bar'],
  ['flow:gte', 'Flujo ≥', 'ml/s'],
  ['flow:lte', 'Flujo ≤', 'ml/s'],
]

const num = (v: unknown, fallback = 0) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

export function pumpMode(phase: GmPhase): PumpMode {
  const pu = phase.pump
  if (typeof pu === 'number') return pu > 0 ? 'power' : 'off'
  if (pu.target === 'pressure') return pu.pressure === -1 ? 'mpressure' : 'pressure'
  return pu.flow === -1 ? 'mflow' : 'flow'
}

/** Cambia el modo conservando lo que tenga sentido del anterior. */
export function withPumpMode(phase: GmPhase, mode: PumpMode): GmPhase {
  const pu = typeof phase.pump === 'number' ? { pressure: 0, flow: 0 } : phase.pump
  const power = typeof phase.pump === 'number' && phase.pump > 0 ? phase.pump : 60
  const pos = (v: number, d: number) => (v > 0 ? v : d)
  const pump: GmPhase['pump'] = (() => {
    switch (mode) {
      case 'off':
        return 0
      case 'power':
        return power
      case 'pressure':
        return { target: 'pressure', pressure: pos(pu.pressure, 9), flow: pos(pu.flow, 0) }
      case 'flow':
        return { target: 'flow', flow: pos(pu.flow, 4), pressure: pos(pu.pressure, 0) }
      case 'mpressure':
        return { target: 'pressure', pressure: -1, flow: pos(pu.flow, 0) }
      case 'mflow':
        return { target: 'flow', flow: -1, pressure: pos(pu.pressure, 0) }
    }
  })()
  return { ...phase, pump }
}

/** "6 bar · máx 4 ml/s", para listas y tooltips. */
export function pumpDesc(phase: GmPhase): string {
  const mode = pumpMode(phase)
  const pu = phase.pump
  if (typeof pu === 'number') return pu > 0 ? `Potencia ${pu} %` : 'Bomba apagada'
  const byPressure = mode === 'pressure' || mode === 'mpressure'
  const target =
    mode === 'mpressure'
      ? 'mantiene presión'
      : mode === 'mflow'
        ? 'mantiene flujo'
        : byPressure
          ? `${pu.pressure} bar`
          : `${pu.flow} ml/s`
  const limit = byPressure ? (pu.flow > 0 ? ` · máx ${pu.flow} ml/s` : '') : pu.pressure > 0 ? ` · máx ${pu.pressure} bar` : ''
  return target + limit
}

export function newPhase(kind: GmPhase['phase'] = 'brew'): GmPhase {
  return {
    name: kind === 'preinfusion' ? 'Preinfusion' : 'Extraction',
    phase: kind,
    valve: 1,
    duration: 10,
    temperature: 0,
    transition: { type: 'instant', duration: 0, adaptive: true },
    pump: { target: 'pressure', pressure: 9, flow: 0 },
  }
}

export function newProfile(): GmProfile {
  return {
    label: 'Perfil nuevo',
    type: 'pro',
    description: '',
    temperature: 93,
    utility: false,
    phases: [newPhase('preinfusion'), newPhase('brew')],
  }
}

/**
 * La pantalla táctil usa fuentes sin tildes ni ñ (Montserrat de LVGL): el
 * título y los nombres de fase se ven mal. La descripción no se muestra ahí.
 */
export function nonAscii(profile: GmProfile): string[] {
  return [profile.label, ...profile.phases.map((p) => p.name)].filter((s) => /[^\x20-\x7E°]/.test(s))
}

const TRANSITIONS = new Set<string>(RAMPS.map(([t]) => t))
const TARGET_TYPES = new Set<string>(['volumetric', 'pressure', 'flow', 'pumped', 'ratio'])

/**
 * Normaliza un perfil que viene de afuera (un JSON importado, un perfil de la
 * máquina con id/favorite/selected). Asume entrada hostil, como `normalize()`
 * del store.
 */
export function cleanProfile(raw: unknown): GmProfile {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const phases = (Array.isArray(o.phases) ? o.phases : []).map((x): GmPhase => {
    const f = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    const t = (f.transition && typeof f.transition === 'object' ? f.transition : {}) as Record<string, unknown>
    const pu = f.pump
    let pump: GmPhase['pump']
    if (typeof pu === 'number') pump = Math.max(0, Math.min(100, Math.round(pu)))
    else {
      const p = (pu && typeof pu === 'object' ? pu : {}) as Record<string, unknown>
      if (p.target === 'off') pump = 0
      else if (p.target === 'power') pump = Math.max(1, Math.min(100, Math.round(num(p.power, 100))))
      else pump = { target: p.target === 'pressure' ? 'pressure' : 'flow', pressure: num(p.pressure), flow: num(p.flow) }
    }
    const targets = (Array.isArray(f.targets) ? f.targets : [])
      .filter((g): g is Record<string, unknown> => !!g && typeof g === 'object' && TARGET_TYPES.has(String(g.type)))
      .map((g): GmTarget => ({
        type: g.type as GmTargetType,
        operator: g.operator === 'lte' ? 'lte' : 'gte',
        value: num(g.value),
      }))
    const phase: GmPhase = {
      name: String(f.name ?? 'Fase'),
      phase: f.phase === 'preinfusion' ? 'preinfusion' : 'brew',
      valve: f.valve === 0 ? 0 : 1,
      duration: num(f.duration, 10),
      temperature: num(f.temperature),
      transition: {
        type: TRANSITIONS.has(String(t.type)) ? (t.type as GmTransitionType) : 'instant',
        duration: num(t.duration),
        adaptive: !!t.adaptive,
        ...(t.target === 'volumetric' || t.target === 'pumped' ? { target: t.target } : {}),
      },
      pump,
    }
    if (targets.length) phase.targets = targets
    return phase
  })
  return {
    label: String(o.label ?? 'Sin nombre'),
    type: o.type === 'standard' ? 'standard' : 'pro',
    description: String(o.description ?? ''),
    temperature: num(o.temperature, 93),
    utility: !!o.utility,
    ...(num(o.dose) ? { dose: num(o.dose) } : {}),
    phases: phases.length ? phases : [newPhase('brew')],
  }
}

// ── curva objetivo ───────────────────────────────────────────────────────────

function ease(type: GmTransitionType, t: number): number {
  switch (type) {
    case 'linear':
      return t
    case 'ease-in':
      return t * t
    case 'ease-out':
      return 1 - (1 - t) * (1 - t)
    case 'ease-in-out':
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
    default:
      return 1
  }
}

export type CurvePoint = { t: number; p: number; f: number; phase: number }
export type Curve = { pts: CurvePoint[]; bounds: { start: number; end: number; name: string }[]; total: number }

/**
 * Los valores OBJETIVO de presión y flujo segundo a segundo, con las rampas
 * resueltas. No es la respuesta de la máquina: la presión real depende de la
 * resistencia de la pastilla. Cada fase dura lo que dice `duration`, que con
 * cortes por peso o presión es solo el tope.
 */
export function buildCurve(profile: GmProfile, step = 0.1): Curve {
  const pts: CurvePoint[] = []
  const bounds: Curve['bounds'] = []
  let t0 = 0
  let lastP = 0
  let lastF = 0
  profile.phases.forEach((f, idx) => {
    const dur = Math.max(0.1, f.duration)
    const mode = pumpMode(f)
    let tp = 0
    let tf = 0
    if (typeof f.pump !== 'number') {
      tp = f.pump.pressure === -1 ? lastP : f.pump.pressure
      tf = f.pump.flow === -1 ? lastF : f.pump.flow
    }
    if (mode === 'off' || mode === 'power') {
      tp = 0
      tf = 0
    }
    const ramp = f.transition.type === 'instant' ? 0 : Math.min(f.transition.duration, dur)
    const fromP = f.transition.adaptive ? lastP : (pts.at(-1)?.p ?? lastP)
    const fromF = f.transition.adaptive ? lastF : (pts.at(-1)?.f ?? lastF)
    for (let s = 0; s <= dur + 1e-9; s += step) {
      const e = ramp > 0 ? ease(f.transition.type, Math.min(1, s / ramp)) : 1
      pts.push({ t: t0 + s, p: fromP + (tp - fromP) * e, f: fromF + (tf - fromF) * e, phase: idx })
    }
    bounds.push({ start: t0, end: t0 + dur, name: f.name })
    lastP = tp
    lastF = tf
    t0 += dur
  })
  return { pts, bounds, total: Math.max(t0, 1) }
}

// ── lo que el perfil promete ─────────────────────────────────────────────────

/**
 * Ventana de tiempo de la descripción ("Claros - Gruesa - 15-20 s - 1:2.5").
 * Se mide desde la primera gota hasta el corte.
 */
export function timeWindow(profile: GmProfile | null | undefined): { min: number; max: number } | null {
  const m = profile?.description.match(/(\d+(?:[.,]\d+)?)\s*[-–a]\s*(\d+(?:[.,]\d+)?)\s*s\b/)
  if (!m) return null
  const min = Number(m[1].replace(',', '.'))
  const max = Number(m[2].replace(',', '.'))
  return min > 0 && max >= min ? { min, max } : null
}

/** Peso de corte del perfil: el `volumetric ≥` de la última fase que lo tenga. */
export function weightTarget(profile: GmProfile | null | undefined): number | null {
  if (!profile) return null
  for (let i = profile.phases.length - 1; i >= 0; i--) {
    const t = profile.phases[i].targets?.find((x) => x.type === 'volumetric' && x.operator === 'gte')
    if (t) return t.value
  }
  return null
}

export function totalDuration(profile: GmProfile): number {
  return profile.phases.reduce((acc, f) => acc + Math.max(0, f.duration), 0)
}
