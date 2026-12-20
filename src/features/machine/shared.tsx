import { useCallback, useEffect, useState } from 'react'
import type { Direction } from '../../lib/dialin'
import { cachedShots, fetchShots, refreshShots, type Shot, type ShotsResponse } from '../../lib/gaggimate'
import { SyncError, getSyncConfig } from '../../lib/sync'
import type { GmProfile, MachineProfile } from '../../store/schema'

/** 2.43 → "2,4"; 6 → "6". */
export function dec(x: number | null | undefined, digits = 1): string {
  if (x == null || !Number.isFinite(x)) return '—'
  return String(Number(x.toFixed(digits))).replace('.', ',')
}

/** "1:2,5" */
export function ratioLabel(dose: number, weight: number): string {
  return dose > 0 ? `1:${dec(weight / dose)}` : '—'
}

/**
 * El perfil con el que se hizo el shot. Primero la copia que el server guardó
 * en el momento (el perfil pudo cambiar después). Si no hay, el del store
 * vinculado a ese id de máquina, archivado o no, pero solo si además se llama
 * igual: la cafetera conserva el id al renombrar, y "GonXa Light" y "Turbo"
 * comparten id siendo perfiles distintos. Mejor sin diagnóstico que juzgar un
 * shot contra la ventana de tiempo de otro perfil.
 */
export function profileForShot(
  shot: Shot,
  snapshots: Record<string, GmProfile> | undefined,
  profiles: MachineProfile[],
): GmProfile | null {
  if (shot.profileHash && snapshots?.[shot.profileHash]) return snapshots[shot.profileHash]
  const linked = profiles.filter((p) => p.machineId === shot.profileId && p.profile.label === shot.profileName)
  return (linked.find((p) => !p.deletedAt) ?? linked[0])?.profile ?? null
}

const DIRECTION_CHIP: Record<Direction, { text: string; cls: string } | null> = {
  coarser: { text: '↑ más grueso', cls: 'verdict--coarser' },
  finer: { text: '↓ más fino', cls: 'verdict--finer' },
  ok: { text: '✓ en punto', cls: 'verdict--ok' },
  unknown: null,
}

export function VerdictChip({ direction }: { direction: Direction }) {
  const chip = DIRECTION_CHIP[direction]
  return chip ? <span className={`verdict ${chip.cls}`}>{chip.text}</span> : null
}

const dayFmt = new Intl.DateTimeFormat('es', { weekday: 'short', day: 'numeric', month: 'short' })
const timeFmt = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit' })

export function dayLabel(iso: string | null): string {
  if (!iso) return 'Sin fecha (la máquina no tenía hora)'
  const d = new Date(iso)
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return 'Hoy'
  if (d.toDateString() === yesterday.toDateString()) return 'Ayer'
  return dayFmt.format(d)
}

export const timeLabel = (iso: string | null) => (iso ? timeFmt.format(new Date(iso)) : '—')

export type ShotsState = {
  data: ShotsResponse | null
  loading: boolean
  error: string | null
  /** Lee la lista del server. `fromMachine` además le pide que consulte la máquina ya. */
  reload: (fromMachine?: boolean) => Promise<void>
  configured: boolean
}

/**
 * La lista de shots: arranca con lo cacheado (sirve sin conexión) y la
 * refresca contra el server al montar.
 */
export function useShots(): ShotsState {
  const [data, setData] = useState<ShotsResponse | null>(() => cachedShots())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const configured = !!getSyncConfig()

  const reload = useCallback(async (fromMachine = false) => {
    const cfg = getSyncConfig()
    if (!cfg) return
    setLoading(true)
    setError(null)
    try {
      setData(fromMachine ? await refreshShots(cfg) : await fetchShots(cfg))
    } catch (e) {
      setError(e instanceof SyncError ? e.message : 'No se pudieron leer los shots.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  return { data, loading, error, reload, configured }
}
