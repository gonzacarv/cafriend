import { normalize } from '../store/persist'
import type { Store } from '../store/schema'
import { mergeStores } from './backup'
import { isUntouchedSeed } from '../store/seed'

/**
 * Sincronización contra un JSON en el servidor de casa (cafriend-sync).
 *
 * El store local sigue siendo la fuente de verdad de la UI: esto es una capa
 * encima que sube y baja el mismo blob que exporta un backup. Si el servidor
 * no está, la app funciona igual y el cambio queda pendiente.
 *
 * La config NO vive en `Settings` a propósito: `serialize(store)` exporta los
 * settings, y el token no tiene por qué viajar en un backup ni subirse al
 * propio servidor.
 */
export type SyncConfig = { url: string; token: string }

const CONFIG_KEY = 'cafriend.sync'
const REV_KEY = 'cafriend.sync.rev'

/** Más que esto el servidor probablemente esté caído, no lento. */
const TIMEOUT_MS = 4000

/**
 * Cuando la app se sirve desde el propio cafriend-sync, la URL es su origen y
 * no hay nada que configurar más que el token. En el APK y en GitHub Pages el
 * origen es otro, así que hay que cargarla a mano.
 */
export function defaultSyncUrl(): string {
  if (typeof location === 'undefined') return ''
  const { origin, hostname, protocol } = location
  if (!protocol.startsWith('http')) return ''
  // `https://localhost` es el WebView del APK; github.io, la web publicada.
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('github.io')) return ''
  return origin
}

/** Normaliza lo que escribió el usuario: sin barra final, con esquema. */
export function cleanUrl(input: string): string {
  const text = input.trim().replace(/\/+$/, '')
  if (!text) return ''
  return /^https?:\/\//i.test(text) ? text : `https://${text}`
}

export function getSyncConfig(): SyncConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY)
    if (!raw) return null
    const cfg = JSON.parse(raw) as Partial<SyncConfig>
    if (!cfg || typeof cfg.token !== 'string' || !cfg.token) return null
    const url = cleanUrl(typeof cfg.url === 'string' ? cfg.url : '') || defaultSyncUrl()
    if (!url) return null
    return { url, token: cfg.token }
  } catch {
    return null
  }
}

export function setSyncConfig(cfg: SyncConfig | null): void {
  try {
    if (!cfg) {
      localStorage.removeItem(CONFIG_KEY)
      localStorage.removeItem(REV_KEY)
      return
    }
    localStorage.setItem(CONFIG_KEY, JSON.stringify({ url: cleanUrl(cfg.url), token: cfg.token.trim() }))
  } catch {
    /* un localStorage que no escribe ya rompió cosas más graves */
  }
}

/**
 * Revisión del servidor que este dispositivo vio por última vez. Es lo que
 * distingue "nadie tocó nada" de "otro dispositivo escribió", y por lo tanto
 * si se puede subir derecho o hay que fusionar.
 */
export function getLastRev(): number {
  // -1 y no 0: "nunca sincronicé" es distinto de "el servidor está en 0", y
  // confundirlos haría creer que nadie escribió cuando en realidad no sabemos.
  const raw = localStorage.getItem(REV_KEY)
  if (raw === null) return -1
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : -1
}

function setLastRev(rev: number): void {
  try {
    localStorage.setItem(REV_KEY, String(rev))
  } catch {
    /* ídem */
  }
}

export class SyncError extends Error {}

export async function request(
  cfg: SyncConfig,
  path: string,
  init?: RequestInit,
  timeoutMs = TIMEOUT_MS,
): Promise<Response> {
  let res: Response
  try {
    res = await fetch(`${cfg.url}${path}`, {
      ...init,
      headers: { ...init?.headers, Authorization: `Bearer ${cfg.token}` },
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    })
  } catch {
    throw new SyncError('No se pudo contactar al servidor.')
  }
  if (res.status === 401) throw new SyncError('El token no es válido.')
  return res
}

export type Remote = { rev: number; store: Store | null }

export async function fetchRemote(cfg: SyncConfig): Promise<Remote> {
  const res = await request(cfg, '/store')
  if (!res.ok) throw new SyncError(`El servidor respondió ${res.status}.`)
  const body = (await res.json()) as { rev?: number; store?: unknown }
  const rev = Number(body.rev)
  return {
    rev: Number.isFinite(rev) ? rev : 0,
    // `store: null` significa servidor vacío, y es distinto de un store vacío:
    // no hay que normalizarlo, porque eso lo volvería un store válido en blanco.
    store: body.store == null ? null : normalize(body.store),
  }
}

/** Sube el store. Devuelve la revisión nueva, o 'conflict' si alguien escribió antes. */
export async function pushRemote(cfg: SyncConfig, store: Store, rev: number): Promise<number | 'conflict'> {
  const res = await request(cfg, '/store', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'If-Match': String(rev) },
    body: JSON.stringify(store),
  })
  if (res.status === 409) return 'conflict'
  if (!res.ok) throw new SyncError(`El servidor rechazó el guardado (${res.status}).`)
  const body = (await res.json()) as { rev?: number }
  return Number(body.rev)
}

/** `GET /health`, para el botón de probar conexión. */
export async function ping(cfg: SyncConfig): Promise<void> {
  let res: Response
  try {
    res = await fetch(`${cfg.url}/health`, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' })
  } catch {
    throw new SyncError('No se pudo contactar al servidor.')
  }
  if (!res.ok) throw new SyncError(`El servidor respondió ${res.status}.`)
  await fetchRemote(cfg)
}

export type SyncOutcome = {
  /** El store que quedó. Igual al local si no hubo nada que traer. */
  store: Store
  rev: number
  /** true si `store` difiere del local y hay que aplicarlo. */
  changed: boolean
}

/**
 * Un ciclo completo de sincronización.
 *
 * El caso que decide todo es el del paso 2: si el servidor está en la misma
 * revisión que vimos la última vez, nadie más escribió y podemos subir el
 * local tal cual. Eso es lo que hace que un borrado se propague — `mergeStores`
 * nunca elimina, así que fusionar siempre resucitaría lo borrado.
 */
/**
 * Las recetas de ejemplo sin tocar que el servidor no tiene se descartan antes
 * de fusionar. Un teléfono recién instalado adopta así las recetas de la cuenta
 * en vez de sumarle las suyas, y borrar una de ejemplo en un dispositivo se
 * propaga a los demás. Si se editó, ya no está "sin tocar" y viaja como
 * cualquier otra.
 */
function withoutOrphanSeeds(local: Store, remote: Store): Store {
  const known = new Set(remote.recipes.map((r) => r.id))
  const recipes = local.recipes.filter((r) => !isUntouchedSeed(r) || known.has(r.id))
  return recipes.length === local.recipes.length ? local : { ...local, recipes }
}

export async function syncNow(local: Store, cfg: SyncConfig, attempt = 0): Promise<SyncOutcome> {
  const remote = await fetchRemote(cfg)

  // Servidor vacío (nuevo o reinstalado): se repuebla con lo nuestro. Nunca al
  // revés: un servidor en blanco no tiene que borrar el teléfono.
  const mustMerge = remote.store !== null && remote.rev !== getLastRev()
  const next = mustMerge ? mergeStores(withoutOrphanSeeds(local, remote.store as Store), remote.store as Store) : local

  const rev = await pushRemote(cfg, next, remote.rev)
  if (rev === 'conflict') {
    // Alguien escribió entre el GET y el PUT. Con un reintento alcanza; si se
    // repite, es mejor fallar y dejar el cambio pendiente que girar en falso.
    if (attempt >= 1) throw new SyncError('El servidor cambió mientras guardábamos. Se reintenta luego.')
    return syncNow(local, cfg, attempt + 1)
  }

  setLastRev(rev)
  return { store: next, rev, changed: next !== local }
}
