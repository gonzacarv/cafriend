import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { normalize } from '../store/persist'
import type { Store } from '../store/schema'

export function serialize(store: Store): string {
  return JSON.stringify(store, null, 2)
}

export function backupFilename(): string {
  return `cafriend-${new Date().toISOString().slice(0, 10)}.json`
}

/** Dispara la descarga del JSON en el teléfono. */
export function downloadBackup(store: Store): void {
  const blob = new Blob([serialize(store)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = backupFilename()
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Sin el timeout Chrome a veces cancela la descarga al revocar el blob.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export type ExportResult = 'shared' | 'downloaded' | 'cancelled'

/**
 * Exporta el backup por el camino que corresponda a la plataforma.
 *
 * En el APK no sirve `<a download>`: el WebView no tiene gestor de descargas,
 * así que el archivo se escribe en la caché y se abre el diálogo del sistema
 * para elegir destino (Archivos, Drive, mandárselo por mensaje). En el
 * navegador se usa la descarga normal.
 */
export async function exportBackup(store: Store): Promise<ExportResult> {
  if (!Capacitor.isNativePlatform()) {
    downloadBackup(store)
    return 'downloaded'
  }

  const { uri } = await Filesystem.writeFile({
    path: backupFilename(),
    data: serialize(store),
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  })

  try {
    await Share.share({
      title: 'Backup de CaFriend',
      dialogTitle: 'Guardar backup',
      files: [uri],
    })
    return 'shared'
  } catch {
    // Cerrar el diálogo del sistema rechaza la promesa: no es un error.
    return 'cancelled'
  }
}

export type ParsedBackup = { store: Store; coffees: number; recipes: number }

/** Parsea y valida un backup. Lanza con un mensaje legible si no sirve. */
export function parseBackup(text: string): ParsedBackup {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('El archivo no es un JSON válido.')
  }
  if (!raw || typeof raw !== 'object' || !('coffees' in raw || 'recipes' in raw)) {
    throw new Error('El archivo no parece un backup de CaFriend.')
  }
  const store = normalize(raw)
  return { store, coffees: store.coffees.length, recipes: store.recipes.length }
}

/**
 * Fusiona un backup con el store actual. Gana el registro con `updatedAt` más
 * nuevo; lo que solo existe de un lado se conserva. Los ajustes quedan como
 * están en el dispositivo — son preferencias locales, no datos.
 */
export function mergeStores(current: Store, incoming: Store): Store {
  return {
    ...current,
    coffees: mergeById(current.coffees, incoming.coffees),
    recipes: mergeById(current.recipes, incoming.recipes),
    // Las preparaciones son inmutables: alcanza con unir por id sin comparar.
    brews: mergeById(current.brews, incoming.brews),
    // Un perfil archivado lleva `deletedAt` y un `updatedAt` nuevo: gana sobre
    // la copia vieja del otro dispositivo en vez de resucitar.
    profiles: mergeById(current.profiles, incoming.profiles),
    shotNotes: mergeById(current.shotNotes, incoming.shotNotes),
  }
}

function mergeById<T extends { id: string; updatedAt?: string }>(current: T[], incoming: T[]): T[] {
  const byId = new Map(current.map((item) => [item.id, item]))
  for (const item of incoming) {
    const existing = byId.get(item.id)
    const stamp = (x: T) => x.updatedAt ?? ''
    if (!existing || stamp(item) > stamp(existing)) byId.set(item.id, item)
  }
  return [...byId.values()]
}
