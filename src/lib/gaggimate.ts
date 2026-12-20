/**
 * Cliente de las rutas de la GaggiMate en cafriend-sync (server/server.mjs).
 *
 * La app nunca habla con la máquina: se sirve por HTTPS y la máquina solo
 * tiene HTTP y ws:// en la LAN. El server copia los shots y sincroniza los
 * perfiles; esto le pregunta a él.
 */
import type { GmProfile } from '../store/schema'
import { SyncError, request, type SyncConfig } from './sync'

/** Métricas de una fase del shot. Ver `summarize()` en server/shotlog.mjs. */
export type ShotPhase = {
  number: number
  name: string
  start: number
  end: number
  exit: string | null
  pressure: number | null
  pressureMax: number | null
  pressureTarget: number | null
  flow: number | null
  flowTarget: number | null
  cupFlow: number | null
  /** Fracción del tiempo con la presión en su objetivo o límite. */
  atPressure: number
  /** Fracción del tiempo con el flujo de bomba en su objetivo o límite. */
  atFlow: number
}

export type Shot = {
  uid: string
  /** Número del shot en la máquina. */
  id: number
  /** ISO, o null si la máquina no tenía hora cuando lo hizo. */
  at: string | null
  epoch: number
  profileId: string
  profileName: string
  rating: number
  duration: number
  brewTime: number
  weight: number
  hasScale: boolean
  firstDrip: number | null
  dripTime: number | null
  exit: string | null
  pressureMax: number
  startPressure: number
  startTemp: number
  targetTemp: number
  phases: ShotPhase[]
  machineNotes: Record<string, unknown> | null
  profileHash: string | null
}

export type MachineStatus = {
  online: boolean
  checkedAt: string | null
  error: string | null
  lastNewAt: string | null
  host: string
}

export type ShotsResponse = {
  machine: MachineStatus
  shots: Shot[]
  /** Perfil exacto con el que se hizo cada shot, por hash. */
  profiles: Record<string, GmProfile>
}

export type ShotSeries = {
  t: number[]
  cp: number[]
  tp: number[]
  fl: number[]
  tf: number[]
  vf: number[]
  v: number[]
  ct: number[]
}

export type ShotDetail = {
  shot: Shot
  profile: GmProfile | null
  phases: { sample: number; number: number; reason: string | null; name: string }[]
  series: ShotSeries
}

export type ProfileSyncState =
  | 'synced'
  | 'local'
  | 'remote'
  | 'conflict'
  | 'link'
  | 'new-local'
  | 'new-remote'
  | 'deleted-local'
  | 'deleted-remote'
  | 'unknown'

export type SyncAction = 'push' | 'pull' | 'delete-remote' | 'delete-local' | 'skip'

export type PlanItem = {
  key: string
  state: ProfileSyncState
  action: SyncAction | null
  actions: SyncAction[]
  localId: string | null
  machineId: string | null
  label: string
  selected: boolean
}

export type Plan = { online: boolean; checkedAt: string | null; error: string | null; items: PlanItem[] }

export type ApplyResult = {
  results: { key: string; label: string; action: SyncAction; ok: boolean; error?: string }[]
  rev: number | null
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `El servidor respondió ${res.status}.`
    try {
      const body = (await res.json()) as { error?: string }
      if (body.error) msg = body.error.charAt(0).toUpperCase() + body.error.slice(1) + '.'
    } catch {
      /* sin cuerpo */
    }
    throw new SyncError(msg)
  }
  return (await res.json()) as T
}

const CACHE_KEY = 'cafriend.shots'

/** Lo último que se bajó, para mostrar la lista sin conexión. */
export function cachedShots(): ShotsResponse | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    return raw ? (JSON.parse(raw) as ShotsResponse) : null
  } catch {
    return null
  }
}

function cache(data: ShotsResponse): ShotsResponse {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data))
  } catch {
    /* sin lugar: la lista se vuelve a pedir */
  }
  return data
}

export async function fetchShots(cfg: SyncConfig): Promise<ShotsResponse> {
  return cache(await json<ShotsResponse>(await request(cfg, '/shots')))
}

/** Le pide al server que lea la máquina ahora, en vez de esperar al próximo minuto. */
export async function refreshShots(cfg: SyncConfig): Promise<ShotsResponse & { added: number }> {
  const data = await json<ShotsResponse & { added: number }>(
    await request(cfg, '/shots/refresh', { method: 'POST' }, 90_000),
  )
  cache(data)
  return data
}

export async function fetchShot(cfg: SyncConfig, uid: string): Promise<ShotDetail> {
  return json<ShotDetail>(await request(cfg, `/shots/${encodeURIComponent(uid)}`, undefined, 10_000))
}

/** `cached` reusa la última lista de la máquina: sirve para los indicadores sin despertar al ESP32. */
export async function fetchPlan(cfg: SyncConfig, cached = false): Promise<Plan> {
  return json<Plan>(await request(cfg, `/machine/profiles/plan${cached ? '?cached=1' : ''}`, undefined, 15_000))
}

export async function applyPlan(cfg: SyncConfig, actions: Record<string, SyncAction>): Promise<ApplyResult> {
  return json<ApplyResult>(
    await request(
      cfg,
      '/machine/profiles/apply',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actions }) },
      60_000,
    ),
  )
}

export const STATE_TEXT: Record<ProfileSyncState, string> = {
  synced: 'Sincronizado',
  local: 'Cambios sin subir',
  remote: 'Cambió en la máquina',
  conflict: 'Cambió en los dos lados',
  link: 'Mismo título, sin vincular',
  'new-local': 'Solo en la app',
  'new-remote': 'Solo en la máquina',
  'deleted-local': 'Archivado en la app',
  'deleted-remote': 'Borrado en la máquina',
  unknown: 'Sin verificar',
}

export const STATE_ICON: Record<ProfileSyncState, string> = {
  synced: '✓',
  local: '↑',
  remote: '↓',
  conflict: '⚠',
  link: '⇄',
  'new-local': '+',
  'new-remote': '↓',
  'deleted-local': '✕',
  'deleted-remote': '✕',
  unknown: '?',
}

export const ACTION_TEXT: Record<SyncAction, string> = {
  push: 'Subir a la máquina',
  pull: 'Traer de la máquina',
  'delete-remote': 'Borrar de la máquina',
  'delete-local': 'Archivar en la app',
  skip: 'No hacer nada',
}
