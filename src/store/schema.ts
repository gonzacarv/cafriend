export const SCHEMA_VERSION = 3

export type BrewMethod = 'espresso' | 'v60'

export type GrindEntry = {
  id: string
  /** Entero 0 (más fino) .. 100 (más grueso). */
  value: number
  /** ISO datetime del cambio. */
  at: string
  note?: string
}

export type GrindTrack = {
  /** Espejo de history[0].value. Se recalcula al editar/borrar entradas. */
  current: number
  /** Más reciente primero. */
  history: GrindEntry[]
}

export type Coffee = {
  id: string
  brand: string
  type: string
  /** ISO-3166 alpha-2, en mayúsculas. '' si no se especificó. */
  countryCode: string
  /** ISO date (YYYY-MM-DD). '' si no se especificó. */
  roastDate: string
  status: 'active' | 'finished'
  createdAt: string
  updatedAt: string
  finishedAt?: string
  grind: Partial<Record<BrewMethod, GrindTrack>>
  /**
   * Ratio preferido para filtrado (ml de agua por gramo de café).
   *
   * Es una decisión deliberada sobre ESTE café, no el último que se usó: una
   * escalera de ratios prepara tazas que todavía no se juzgaron, y guardar la
   * última automáticamente dejaría como "preferido" al que simplemente vino
   * al final. Se fija a mano o desde el resumen de una preparación.
   */
  filterRatio?: number
}

/**
 * Cómo se ocupa la ventana de tiempo de un vertido.
 *
 * No es un detalle de presentación: es la diferencia entre las escuelas. Rao
 * vierte continuo a propósito después del bloom; Kasuya pulsa y espera a que
 * el lecho casi drene. El bloom es pulsado siempre, en las tres.
 */
export type PourStyle = 'pulse' | 'continuous'

/**
 * Qué mirar mientras no se vierte. El asistente lo muestra durante la espera
 * del paso; es la única guía disponible cuando el objetivo no es un número de
 * balanza sino el estado del lecho. Editable por paso.
 */
export type StepHint = { hint?: string }

export type Step =
  | ({
      id: string
      kind: 'bloom' | 'pour'
      label: string
      startSec: number
      endSec: number
      /** Fracción acumulada del agua total al terminar el paso (0..1). */
      cumulative: number
      /** 'pulse' vierte a `flowRate` y espera el resto; 'continuous' llena la ventana. */
      style: PourStyle
    } & StepHint)
  | ({ id: string; kind: 'wait'; label: string; startSec: number; endSec: number } & StepHint)
  | ({ id: string; kind: 'drawdown'; label: string; startSec: number; maxEndSec: number } & StepHint)

/** Texto por defecto de la pista, según lo que se espera en ese paso. */
export const DEFAULT_HINT = {
  pulse: 'debería quedar casi drenado, no seco',
  drawdown: 'el filtro debería quedar seco al terminar',
} as const

export type Recipe = {
  id: string
  name: string
  author?: string
  /** ml de agua total por gramo de café. 15 = ratio 1:15. */
  ratio: number
  /** g/s de referencia para los pasos pulsados. */
  flowRate: number
  steps: Step[]
  notes?: string
  createdAt: string
  updatedAt: string
}

/** Caudal cómodo de una pava de cuello de ganso. */
export const DEFAULT_FLOW_RATE = 6

/** Por encima de esto ninguna pava vierte de forma controlada. */
export const MAX_FLOW_RATE = 8

export type Settings = {
  sound: boolean
  haptics: boolean
  /** ml de agua retenidos por gramo de café molido. */
  absorptionMlPerG: number
  /** ISO datetime del último export, para el aviso de respaldo. */
  lastExportAt?: string
  /** Gramos de café por shot. La máquina pesa la taza, no la canasta. */
  espressoDose: number
}

/**
 * Una preparación de filtrado ya hecha.
 *
 * Es lo que convierte una escalera de pruebas en conocimiento: sin registrar
 * qué ratio y qué molienda se usaron y cómo salió, la comparación vive en la
 * memoria y a los tres cafés se mezcló.
 */
export type Brew = {
  id: string
  /** ISO datetime del fin de la preparación. */
  at: string
  coffeeId?: string
  /** Nombre de la receta, desnormalizado: la receta se puede borrar después. */
  recipeName: string
  dose: number
  totalWater: number
  ratio: number
  /** Molienda de filtro usada, si el café la tenía cargada. */
  grind?: number
  /** 1 a 5. Sin puntaje si el usuario no lo cargó. */
  score?: number
  note?: string
}

export const MIN_RATIO = 10
export const MAX_RATIO = 20

// ── GaggiMate ────────────────────────────────────────────────────────────────
//
// Los perfiles se guardan con la forma JSON del firmware (ver docs/gaggimate.md):
// es lo que se sube tal cual y lo que se compara contra la máquina.

export type GmTransitionType = 'instant' | 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out'
export type GmTargetType = 'volumetric' | 'pressure' | 'flow' | 'pumped' | 'ratio'

/**
 * Entero 0–100 (0 = Off, >0 = Power %) u objeto. En el objeto solo `pressure`
 * es control por presión; cualquier otro es por flujo. El campo que no es el
 * objetivo es el límite (0 = sin límite), y -1 mantiene el valor anterior.
 */
export type GmPump = number | { target: 'pressure' | 'flow'; pressure: number; flow: number }

export type GmTarget = { type: GmTargetType; operator: 'gte' | 'lte'; value: number }

export type GmPhase = {
  name: string
  phase: 'preinfusion' | 'brew'
  valve: 0 | 1
  /** Segundos. Si la fase tiene `targets`, es el tope. */
  duration: number
  /** 0 = la del perfil. */
  temperature: number
  transition: { type: GmTransitionType; duration: number; adaptive: boolean; target?: 'volumetric' | 'pumped' }
  pump: GmPump
  targets?: GmTarget[]
}

export type GmProfile = {
  label: string
  type: 'pro' | 'standard'
  description: string
  temperature: number
  utility: boolean
  dose?: number
  phases: GmPhase[]
}

/**
 * Un perfil de la cafetera. Se edita acá con la máquina apagada y el server lo
 * sincroniza con ella (server/profiles.mjs). Archivar no borra: deja
 * `deletedAt`, que además es lo que hace que el borrado se propague entre
 * dispositivos sin que una fusión lo resucite.
 */
export type MachineProfile = {
  id: string
  /** Id que le dio la máquina. Sin él, todavía no se subió nunca. */
  machineId?: string
  profile: GmProfile
  createdAt: string
  updatedAt: string
  deletedAt?: string
}

export type Taste = 'sour' | 'balanced' | 'bitter'

/**
 * Lo que la máquina no sabe de un shot: qué café era y cómo salió. El shot en
 * sí vive en el server (/shots); esto se guarda en el store para poder
 * cargarlo sin conexión.
 */
export type ShotNote = {
  /** El `uid` del shot en el server. */
  id: string
  coffeeId?: string
  /** Molienda de espresso usada. */
  grind?: number
  /** Gramos, si no fue la dosis de siempre. */
  dose?: number
  taste?: Taste
  /** 1 a 5. */
  score?: number
  note?: string
  updatedAt: string
}

export type Store = {
  schemaVersion: number
  coffees: Coffee[]
  recipes: Recipe[]
  brews: Brew[]
  profiles: MachineProfile[]
  shotNotes: ShotNote[]
  settings: Settings
}

export const DEFAULT_SETTINGS: Settings = {
  sound: true,
  haptics: true,
  absorptionMlPerG: 2,
  espressoDose: 18,
}

export const GRIND_MIN = 0
export const GRIND_MAX = 100

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** Los pasos con objetivo de peso; los `wait`/`drawdown` no lo tienen. */
export function hasTarget(step: Step): step is Extract<Step, { cumulative: number }> {
  return step.kind === 'bloom' || step.kind === 'pour'
}

export function stepEnd(step: Step): number {
  return step.kind === 'drawdown' ? step.maxEndSec : step.endSec
}
