import { useEffect, useState } from 'react'
import { Sheet } from '../../ui/Sheet'
import {
  ACTION_TEXT,
  STATE_ICON,
  STATE_TEXT,
  applyPlan,
  fetchPlan,
  type ApplyResult,
  type Plan,
  type SyncAction,
} from '../../lib/gaggimate'
import { SyncError, getSyncConfig } from '../../lib/sync'
import type { SyncStatus } from '../../store/useSync'

type Stage = 'uploading' | 'planning' | 'ready' | 'applying' | 'done' | 'error'

/**
 * Sincronizar perfiles con la cafetera, en tres pasos: subir lo último de la
 * app al servidor (que es quien habla con la máquina), mostrar qué cambió de
 * cada lado con la acción propuesta, y aplicar lo que se confirme.
 */
export function SyncSheet({ sync, onClose, onDone }: { sync: SyncStatus; onClose: () => void; onDone: () => void }) {
  const [stage, setStage] = useState<Stage>('uploading')
  const [plan, setPlan] = useState<Plan | null>(null)
  const [choices, setChoices] = useState<Record<string, SyncAction>>({})
  const [result, setResult] = useState<ApplyResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Borrar de la cafetera pide un segundo toque, con el número a la vista.
  const [armed, setArmed] = useState(false)

  useEffect(() => {
    let alive = true
    const fail = (msg: string) => {
      if (!alive) return
      setError(msg)
      setStage('error')
    }
    void (async () => {
      const cfg = getSyncConfig()
      if (!cfg) return fail('Conectá el servidor en Ajustes → Sincronización.')
      if (!(await sync.syncNow())) return fail('No se pudo subir lo último de la app al servidor.')
      if (!alive) return
      setStage('planning')
      try {
        const p = await fetchPlan(cfg)
        if (!alive) return
        if (!p.online) return fail(`La cafetera ${p.error ?? 'no responde'}. Prendela y volvé a intentar.`)
        setPlan(p)
        setChoices(Object.fromEntries(p.items.map((i) => [i.key, i.action ?? 'skip'])))
        setStage('ready')
      } catch (e) {
        fail(e instanceof SyncError ? e.message : 'No se pudo comparar con la cafetera.')
      }
    })()
    return () => {
      alive = false
    }
    // Una sola pasada al abrir.
  }, [])

  const pending = plan?.items.filter((i) => i.state !== 'synced') ?? []
  const synced = (plan?.items.length ?? 0) - pending.length
  const chosen = Object.fromEntries(Object.entries(choices).filter(([, a]) => a && a !== 'skip'))
  const deletes = Object.values(chosen).filter((a) => a === 'delete-remote').length

  const apply = async () => {
    const cfg = getSyncConfig()
    if (!cfg) return
    setStage('applying')
    try {
      const res = await applyPlan(cfg, chosen)
      setResult(res)
      // El server escribió el store: hay que traerlo.
      await sync.syncNow()
      setStage('done')
      onDone()
    } catch (e) {
      setError(e instanceof SyncError ? e.message : 'No se pudo aplicar.')
      setStage('error')
    }
  }

  return (
    <Sheet title="Sincronizar con la cafetera" onClose={onClose}>
      {stage === 'uploading' && <div className="notice">Subiendo lo último de la app al servidor…</div>}
      {stage === 'planning' && <div className="notice">Comparando con la cafetera…</div>}
      {stage === 'applying' && <div className="notice">Aplicando en la cafetera…</div>}
      {stage === 'error' && <div className="issues">{error}</div>}

      {stage === 'ready' && plan && (
        <>
          {pending.length === 0 ? (
            <div className="notice">Todo al día: los {synced} perfiles son iguales en la app y en la cafetera.</div>
          ) : (
            <>
              {pending.map((it) => (
                <div key={it.key} className="sync-item">
                  <div className="sync-item__head">
                    <span className={`sync-badge sync-badge--${it.state}`}>{STATE_ICON[it.state]}</span>
                    <div>
                      <div className="sync-item__label">{it.label || it.machineId}</div>
                      <div className="subtitle">
                        {STATE_TEXT[it.state]}
                        {it.selected && ' · es el perfil seleccionado en la cafetera'}
                      </div>
                    </div>
                  </div>
                  <select
                    className="select"
                    aria-label={`Acción para ${it.label}`}
                    value={choices[it.key] ?? 'skip'}
                    onFocus={() => setArmed(false)}
                    onChange={(e) => setChoices((c) => ({ ...c, [it.key]: e.target.value as SyncAction }))}
                  >
                    {it.actions.map((a) => (
                      <option key={a} value={a}>
                        {ACTION_TEXT[a]}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
              {synced > 0 && <div className="subtitle">Y {synced} sincronizados, sin nada que hacer.</div>}
              <button
                type="button"
                className="btn btn--primary btn--block"
                style={{ marginTop: 14 }}
                disabled={!Object.keys(chosen).length}
                onClick={() => {
                  if (deletes && !armed) return setArmed(true)
                  void apply()
                }}
              >
                {deletes && armed
                  ? `Tocá de nuevo: borra ${deletes} de la cafetera`
                  : `Aplicar ${Object.keys(chosen).length || ''}${deletes ? ` (borra ${deletes} de la cafetera)` : ''}`}
              </button>
              <div className="subtitle" style={{ marginTop: 8 }}>
                Subir un perfil hace que la cafetera recargue el seleccionado: se pierde el ajuste de peso que hayas hecho
                con +/− en la pantalla.
              </div>
            </>
          )}
        </>
      )}

      {stage === 'done' && result && (
        <>
          <ul className="sync-results">
            {result.results.map((r) => (
              <li key={r.key} className={r.ok ? '' : 'sync-results__err'}>
                {r.ok ? '✓' : '✗'} {ACTION_TEXT[r.action]}: {r.label}
                {r.error && ` — ${r.error}`}
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn--block" onClick={onClose}>
            Listo
          </button>
        </>
      )}
    </Sheet>
  )
}
