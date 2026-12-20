/**
 * Diagnóstico de molienda de un shot.
 *
 * El server da hechos (cuánto tardó, a qué presión, si el flujo llegó a su
 * objetivo); acá se interpretan contra lo que pedía el perfil y contra el
 * sabor, si se cargó. Es una orientación, como el diagnóstico por drenado del
 * V60, con las mismas advertencias:
 *
 *  1. La molienda no es lo único: la dosis, el armado de la pastilla y la
 *     edad del café mueven el tiempo tanto como un punto del molino.
 *  2. La ventana de tiempo sale de la descripción del perfil. Si no la tiene,
 *     se juzga solo por cómo se comportó la bomba.
 *  3. El sabor manda. Si un shot "fuera de tiempo" sabe bien, está bien.
 */
import type { Coffee, GmProfile, ShotNote } from '../store/schema'
import type { Shot } from './gaggimate'
import { pumpMode, timeWindow, weightTarget } from './gmprofile'

export type Direction = 'finer' | 'coarser' | 'ok' | 'unknown'

export type Diagnosis = {
  direction: Direction
  /** Una línea: "Molé más grueso". */
  headline: string
  /** Por qué, en el orden en que pesaron. */
  reasons: string[]
  /** Cuánto mover el molino, cuando hay dirección. */
  step: string | null
}

/** Debajo de esto no fue un shot sino un flush, una purga o un corte a mano. */
const MIN_SHOT_G = 15
/** Margen alrededor de la ventana de tiempo antes de decir algo. */
const SLACK_S = 1

/** 6 → "6", 2.43 → "2,4": sin ceros de más, con coma decimal. */
const fmt = (x: number | null | undefined, d = 1) => (x == null ? '—' : String(Number(x.toFixed(d))).replace('.', ','))

export function diagnose(shot: Shot, profile: GmProfile | null, note?: ShotNote): Diagnosis {
  if (profile?.utility) return { direction: 'unknown', headline: 'Perfil utilitario', reasons: [], step: null }
  if (shot.weight < MIN_SHOT_G) {
    return {
      direction: 'unknown',
      headline: 'No parece un shot',
      reasons: [`Terminó con ${fmt(shot.weight)} g en la taza.`],
      step: null,
    }
  }

  // Cortado a mano: lejos del peso y sin llegar al tope de tiempo. El tiempo de
  // un shot interrumpido no dice nada de la molienda.
  const cut = weightTarget(profile)
  const tail = shot.phases.at(-1)
  const tailDef = tail && profile?.phases[tail.number]
  const capped = !!tail && !!tailDef && tail.end - tail.start >= tailDef.duration - 1
  if (cut && shot.weight < cut * 0.7 && !capped && !note?.taste) {
    return {
      direction: 'unknown',
      headline: 'Cortado antes del peso',
      reasons: [`Terminó con ${fmt(shot.weight)} g de los ${fmt(cut, 0)} del perfil, sin llegar al tope de tiempo: ¿lo cortaste a mano?`],
      step: null,
    }
  }

  let score = 0 // > 0: más grueso; < 0: más fino
  let strong = false
  const reasons: string[] = []

  // 1. Cómo se comportó la bomba en las fases de extracción, contra su modo.
  for (const ph of shot.phases) {
    const def = profile?.phases[ph.number]
    if (!def || def.phase !== 'brew' || ph.end - ph.start < 4) continue
    const mode = pumpMode(def)
    if (mode === 'flow' && ph.pressureTarget && ph.flowTarget) {
      if (ph.atPressure >= 0.5 && (ph.flow ?? 0) < ph.flowTarget - 0.5) {
        score += 2
        strong = true
        reasons.push(
          `En ${ph.name} la presión quedó pegada al límite de ${fmt(ph.pressureTarget)} bar el ${Math.round(ph.atPressure * 100)} % del tiempo, y la bomba llegó a ${fmt(ph.flow)} de ${fmt(ph.flowTarget)} ml/s: la pastilla frena más de lo que el perfil espera.`,
        )
      } else if (ph.atFlow >= 0.6 && ph.pressureMax != null && ph.pressureMax < ph.pressureTarget * 0.5) {
        score -= 1
        reasons.push(
          `En ${ph.name} el flujo salió sin resistencia: la presión no pasó de ${fmt(ph.pressureMax)} bar con un límite de ${fmt(ph.pressureTarget)}.`,
        )
      }
    } else if (mode === 'pressure' && ph.pressureTarget) {
      if (ph.atFlow >= 0.5 && ph.pressure != null && ph.pressure < ph.pressureTarget - 1) {
        score -= 2
        strong = true
        reasons.push(
          `En ${ph.name} la bomba llegó a su tope de flujo y aun así la presión quedó en ${fmt(ph.pressure)} de ${fmt(ph.pressureTarget)} bar: la pastilla no ofrece resistencia.`,
        )
      }
    }
  }

  // 2. Cortó por tiempo antes de llegar al peso.
  const target = weightTarget(profile)
  const last = shot.phases.at(-1)
  const lastDef = last && profile?.phases[last.number]
  if (target && last && lastDef && shot.weight < target - 2 && last.end - last.start >= lastDef.duration - 1) {
    score += 2
    strong = true
    reasons.push(
      `La última fase llegó a su tope de ${fmt(lastDef.duration, 0)} s y cortó con ${fmt(shot.weight)} g de los ${fmt(target, 0)} que pedía.`,
    )
  }

  // 3. Tiempo desde la primera gota contra la ventana del perfil.
  const window = timeWindow(profile)
  let timeVerdict: Direction = 'unknown'
  if (window && shot.dripTime != null) {
    const t = shot.dripTime
    if (t < window.min - SLACK_S) {
      timeVerdict = 'finer'
      score -= 1
      reasons.push(`Corrió ${fmt(t)} s desde la primera gota; el perfil pide ${window.min}–${window.max} s.`)
    } else if (t > window.max + SLACK_S) {
      timeVerdict = 'coarser'
      score += 1
      reasons.push(`Corrió ${fmt(t)} s desde la primera gota; el perfil pide ${window.min}–${window.max} s.`)
    } else {
      timeVerdict = 'ok'
      reasons.push(`Corrió ${fmt(t)} s desde la primera gota, dentro de los ${window.min}–${window.max} s del perfil.`)
    }
  }

  // 4. El sabor, si se cargó, manda.
  const machineSays: Direction = score > 0 ? 'coarser' : score < 0 ? 'finer' : timeVerdict === 'ok' ? 'ok' : 'unknown'
  let direction = machineSays
  if (note?.taste === 'sour') {
    direction = 'finer'
    reasons.unshift(
      machineSays === 'coarser'
        ? 'Salió ácido: aunque los números piden más grueso, el sabor manda. Más fino, o una dosis un poco mayor.'
        : 'Salió ácido: le falta extracción.',
    )
  } else if (note?.taste === 'bitter') {
    direction = 'coarser'
    reasons.unshift(
      machineSays === 'finer'
        ? 'Salió amargo: aunque los números piden más fino, el sabor manda. Más grueso, o bajar la temperatura.'
        : 'Salió amargo: se pasó de extracción.',
    )
  } else if (note?.taste === 'balanced') {
    reasons.unshift(
      machineSays === 'ok' || machineSays === 'unknown'
        ? 'Salió equilibrado.'
        : 'Salió equilibrado: aunque los números no son los del perfil, si te gusta así, no hace falta tocar nada.',
    )
    direction = 'ok'
  }

  if (direction === 'unknown' && !reasons.length) {
    reasons.push('Sin la ventana de tiempo ni el modo de bomba del perfil, no hay contra qué comparar.')
  }

  const step = direction === 'finer' || direction === 'coarser' ? (strong ? '1 o 2 puntos' : '1 punto') : null
  const headline =
    direction === 'coarser'
      ? 'Molé más grueso'
      : direction === 'finer'
        ? 'Molé más fino'
        : direction === 'ok'
          ? 'Está en punto'
          : 'Sin diagnóstico'
  return { direction, headline, reasons, step }
}

// ── qué café era ─────────────────────────────────────────────────────────────

/** Hasta dónde un cambio de molienda dice algo sobre un shot. */
const NEAR_MS = 3 * 60 * 60 * 1000

/**
 * La molienda de espresso vigente de un café a una hora dada: la última
 * entrada del historial anterior al shot. Un ajuste hecho justo después del
 * shot (el caso típico: probé, salió lento, abrí un punto) no cuenta.
 */
export function grindAt(coffee: Coffee, at: string): number | undefined {
  const t = Date.parse(at)
  return coffee.grind.espresso?.history.find((e) => Date.parse(e.at) <= t)?.value
}

/**
 * El café cuyo molino se tocó más cerca del shot, dentro de unas horas. Es lo
 * que deja CaFriend como rastro de "estaba haciendo este café".
 */
export function suggestCoffee(coffees: Coffee[], at: string | null): { coffee: Coffee; grind?: number } | null {
  if (!at) return null
  const t = Date.parse(at)
  let best: { coffee: Coffee; dist: number } | null = null
  for (const coffee of coffees) {
    for (const e of coffee.grind.espresso?.history ?? []) {
      const dist = Math.abs(Date.parse(e.at) - t)
      if (dist <= NEAR_MS && (!best || dist < best.dist)) best = { coffee, dist }
    }
  }
  return best ? { coffee: best.coffee, grind: grindAt(best.coffee, at) } : null
}
