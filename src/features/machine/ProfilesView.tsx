import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { STATE_ICON, STATE_TEXT, fetchPlan, type Plan } from '../../lib/gaggimate'
import { cleanProfile, newProfile, timeWindow, totalDuration, weightTarget } from '../../lib/gmprofile'
import { relativeTime } from '../../lib/format'
import { getSyncConfig } from '../../lib/sync'
import { useStore } from '../../store/useStore'
import type { SyncStatus } from '../../store/useSync'
import { newId, type GmProfile, type MachineProfile } from '../../store/schema'
import { ProfileChart } from './ProfileChart'
import { ProfileEditor } from './ProfileEditor'
import { SyncSheet } from './SyncSheet'
import { dec } from './shared'

const byLabel = (a: MachineProfile, b: MachineProfile) =>
  Number(a.profile.utility) - Number(b.profile.utility) || a.profile.label.localeCompare(b.profile.label)

export function ProfilesView({ sync }: { sync: SyncStatus }) {
  const { store, actions } = useStore()
  const [plan, setPlan] = useState<Plan | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [importMsg, setImportMsg] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const configured = !!getSyncConfig()

  const active = useMemo(() => store.profiles.filter((p) => !p.deletedAt).sort(byLabel), [store.profiles])
  const archived = useMemo(
    () => store.profiles.filter((p) => p.deletedAt).sort((a, b) => b.deletedAt!.localeCompare(a.deletedAt!)),
    [store.profiles],
  )

  // Los indicadores usan la última lista que el server leyó de la máquina:
  // no la despiertan. Se recalculan un rato después de cada cambio, cuando el
  // sync ya subió el store.
  const loadPlan = useCallback(() => {
    const cfg = getSyncConfig()
    if (!cfg) return
    fetchPlan(cfg, true)
      .then(setPlan)
      .catch(() => {})
  }, [])
  useEffect(() => {
    const t = setTimeout(loadPlan, plan ? 4000 : 0)
    return () => clearTimeout(t)
  }, [store.profiles, loadPlan])

  const itemFor = useMemo(() => new Map((plan?.items ?? []).filter((i) => i.localId).map((i) => [i.localId!, i])), [plan])
  const onlyMachine = (plan?.items ?? []).filter((i) => !i.localId && i.state === 'new-remote')
  const outOfSync = (plan?.items ?? []).filter((i) => i.state !== 'synced').length

  const create = (profile: GmProfile, open = true) => {
    const t = new Date().toISOString()
    const record: MachineProfile = { id: newId(), profile, createdAt: t, updatedAt: t }
    actions.saveProfile(record)
    if (open) setEditing(record.id)
    return record
  }

  const importFiles = async (files: FileList | null) => {
    if (!files?.length) return
    let ok = 0
    const bad: string[] = []
    for (const file of Array.from(files)) {
      try {
        const raw = JSON.parse(await file.text())
        for (const p of Array.isArray(raw) ? raw : [raw]) {
          if (!p || typeof p !== 'object' || !Array.isArray(p.phases)) throw new Error()
          create(cleanProfile(p), false)
          ok++
        }
      } catch {
        bad.push(file.name)
      }
    }
    setImportMsg(
      `${ok ? `Importado${ok > 1 ? 's' : ''} ${ok} perfil${ok > 1 ? 'es' : ''}.` : ''}${bad.length ? ` No se pudo leer: ${bad.join(', ')}.` : ''}`.trim(),
    )
    if (fileRef.current) fileRef.current.value = ''
  }

  const record = editing ? store.profiles.find((p) => p.id === editing) : undefined

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <button type="button" className="btn btn--primary" onClick={() => create(newProfile())}>
          + Perfil
        </button>
        <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
          Importar JSON
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          multiple
          hidden
          onChange={(e) => void importFiles(e.target.files)}
        />
      </div>
      {configured ? (
        <button type="button" className="btn btn--block" onClick={() => setSyncing(true)}>
          ⇅ Sincronizar con la cafetera
          {outOfSync > 0 && <span className="sync-count">{outOfSync}</span>}
        </button>
      ) : (
        <div className="notice">
          Los perfiles se guardan en la app. Para subirlos a la cafetera, conectá el servidor en Ajustes →
          Sincronización.
        </div>
      )}
      {plan?.checkedAt && (
        <div className="subtitle" style={{ margin: '8px 0 0' }}>
          Comparado con la cafetera {relativeTime(plan.checkedAt)}
          {!plan.online && ' (no respondió: los indicadores muestran solo cambios de la app)'}
        </div>
      )}
      {importMsg && (
        <div className="notice" style={{ marginTop: 10 }}>
          {importMsg}
        </div>
      )}

      {active.length === 0 ? (
        <div className="empty">
          <span className="empty__icon">📈</span>
          <div>No hay perfiles en la app.</div>
          <div style={{ marginTop: 4 }}>Creá uno o traelos de la cafetera con “Sincronizar”.</div>
        </div>
      ) : (
        <div className="card-list" style={{ marginTop: 16 }}>
          {active.map((p) => {
            const item = itemFor.get(p.id)
            const span = timeWindow(p.profile)
            const cut = weightTarget(p.profile)
            return (
              <button key={p.id} type="button" className="card card--tappable profile-card" onClick={() => setEditing(p.id)}>
                <div className="profile-card__head">
                  <span className="profile-card__name">{p.profile.label}</span>
                  {item && (
                    <span className={`sync-badge sync-badge--${item.state}`} title={STATE_TEXT[item.state]}>
                      {STATE_ICON[item.state]}
                    </span>
                  )}
                </div>
                {p.profile.description && <div className="subtitle profile-card__desc">{p.profile.description}</div>}
                <ProfileChart profile={p.profile} compact />
                <div className="subtitle tnum">
                  {p.profile.phases.length} fases · {dec(p.profile.temperature)} °C · hasta {dec(totalDuration(p.profile), 0)} s
                  {cut ? ` · corte ${dec(cut)} g` : ''}
                  {span ? ` · ${span.min}–${span.max} s` : ''}
                  {p.profile.utility ? ' · utilitario' : ''}
                  {!p.machineId && ' · sin subir'}
                </div>
              </button>
            )
          })}
        </div>
      )}

      {onlyMachine.length > 0 && (
        <div className="notice" style={{ marginTop: 14 }}>
          En la cafetera hay {onlyMachine.length} perfil{onlyMachine.length > 1 ? 'es' : ''} que no está
          {onlyMachine.length > 1 ? 'n' : ''} en la app: {onlyMachine.map((i) => i.label).join(', ')}. Se traen al
          sincronizar.
        </div>
      )}

      {archived.length > 0 && (
        <>
          <button type="button" className="link-btn section-toggle" onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? '▾' : '▸'} Archivados ({archived.length})
          </button>
          {showArchived && (
            <div>
              {archived.map((p) => (
                <div key={p.id} className="archived-row">
                  <div>
                    <div>{p.profile.label}</div>
                    <div className="subtitle">archivado {relativeTime(p.deletedAt!)}</div>
                  </div>
                  <button type="button" className="btn" onClick={() => actions.restoreProfile(p.id)}>
                    Restaurar
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {record && (
        <ProfileEditor
          key={record.id}
          record={record}
          onClose={() => setEditing(null)}
          onSave={(profile) => actions.saveProfile({ ...record, profile })}
          onDuplicate={() => create({ ...structuredClone(record.profile), label: `${record.profile.label} copia` })}
          onArchive={() => actions.archiveProfile(record.id)}
        />
      )}

      {syncing && <SyncSheet sync={sync} onClose={() => setSyncing(false)} onDone={loadPlan} />}
    </>
  )
}
