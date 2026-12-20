import { useCallback, useEffect, useRef, useState } from 'react'
import { SyncError, getSyncConfig, syncNow, type SyncConfig } from '../lib/sync'
import type { Store } from './schema'
import { useStore } from './useStore'

/**
 * `off`      sin configurar: la app se comporta como siempre.
 * `syncing`  hay un ciclo en curso.
 * `idle`     al día con el servidor.
 * `pending`  hay cambios locales sin subir (servidor caído o sin red).
 * `error`    el último intento falló; el próximo se dispara solo.
 */
export type SyncState = 'off' | 'syncing' | 'idle' | 'pending' | 'error'

export type SyncStatus = {
  state: SyncState
  lastSyncAt: string | null
  error: string | null
  /**
   * Fuerza un ciclo ahora. Resuelve `true` si quedó al día con el server:
   * el sync con la máquina lo espera para que el server tenga lo último.
   */
  syncNow: () => Promise<boolean>
  /** Vuelve a leer la config de localStorage después de guardarla. */
  reload: () => void
}

/** Lo que se espera a que el usuario deje de tocar antes de subir. */
const DEBOUNCE_MS = 2500

const LAST_SYNC_KEY = 'cafriend.sync.at'

/**
 * Sincroniza el store contra el servidor sin que la UI dependa de ello.
 *
 * El orden importa: la app ya renderizó con los datos locales antes de que
 * esto corra, así que nunca hay pantalla de espera y un servidor caído no se
 * nota más que en el estado que muestra Ajustes.
 */
export function useSync(): SyncStatus {
  const { store, actions } = useStore()
  const [config, setConfig] = useState<SyncConfig | null>(() => getSyncConfig())
  const [state, setState] = useState<SyncState>(() => (getSyncConfig() ? 'syncing' : 'off'))
  const [error, setError] = useState<string | null>(null)
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(() => localStorage.getItem(LAST_SYNC_KEY))

  /**
   * JSON del último store que el servidor ya tiene. Es la guarda contra el
   * loop: aplicar lo remoto con `replaceStore` cambia `store`, y sin esto ese
   * cambio dispararía otro push, que dispararía otro sync.
   */
  const synced = useRef<string | null>(null)
  const running = useRef(false)
  /** El store más reciente, para no recrear el efecto en cada tecla. */
  const latest = useRef<Store>(store)
  latest.current = store

  const run = useCallback(
    async (cfg: SyncConfig) => {
      // Dos ciclos a la vez se pisarían con 409 mutuos. El que llega segundo
      // no se pierde: el efecto de `store` lo vuelve a agendar.
      if (running.current) return false
      running.current = true
      setState('syncing')
      setError(null)
      try {
        const out = await syncNow(latest.current, cfg)
        synced.current = JSON.stringify(out.store)
        if (out.changed) actions.replaceStore(out.store)
        const at = new Date().toISOString()
        localStorage.setItem(LAST_SYNC_KEY, at)
        setLastSyncAt(at)
        setState('idle')
        return true
      } catch (e) {
        setError(e instanceof SyncError ? e.message : 'Error inesperado al sincronizar.')
        setState('error')
        return false
      } finally {
        running.current = false
      }
    },
    [actions],
  )

  const trigger = useCallback(async () => {
    const cfg = getSyncConfig()
    setConfig(cfg)
    if (!cfg) {
      setState('off')
      return false
    }
    // Si ya hay un ciclo en curso, se espera a que termine y se corre otro:
    // quien llama quiere que el server tenga lo que hay ahora.
    for (let i = 0; i < 20 && running.current; i++) await new Promise((r) => setTimeout(r, 150))
    return run(cfg)
  }, [run])

  const reload = useCallback(() => {
    const cfg = getSyncConfig()
    setConfig(cfg)
    synced.current = null
    if (!cfg) {
      setState('off')
      setError(null)
    }
  }, [])

  // Primer ciclo al abrir la app.
  useEffect(() => {
    if (config) void run(config)
  }, [config, run])

  // Cada cambio del store, con debounce: una edición son muchos renders.
  useEffect(() => {
    if (!config) return
    if (synced.current === null) return // todavía no sabemos qué tiene el servidor
    if (JSON.stringify(store) === synced.current) return

    setState((s) => (s === 'syncing' ? s : 'pending'))
    const timer = setTimeout(() => void run(config), DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [store, config, run])

  // Volver de segundo plano o recuperar la red es cuando más sentido tiene
  // reintentar: es el momento en que el servidor vuelve a estar al alcance.
  useEffect(() => {
    if (!config) return
    const retry = () => {
      if (document.visibilityState === 'visible') void run(config)
    }
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', retry)
    return () => {
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', retry)
    }
  }, [config, run])

  return { state, lastSyncAt, error, syncNow: trigger, reload }
}
