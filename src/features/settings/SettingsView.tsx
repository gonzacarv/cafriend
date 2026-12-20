import { useRef, useState } from 'react'
import { useStore } from '../../store/useStore'
import { exportBackup, mergeStores, parseBackup, serialize, type ParsedBackup } from '../../lib/backup'
import { relativeTime } from '../../lib/format'
import { Sheet } from '../../ui/Sheet'
import { seedRecipes } from '../../store/seed'
import { newId } from '../../store/schema'
import {
  SyncError,
  cleanUrl,
  defaultSyncUrl,
  getSyncConfig,
  ping,
  setSyncConfig,
} from '../../lib/sync'
import type { SyncStatus } from '../../store/useSync'

export function SettingsView({ sync }: { sync: SyncStatus }) {
  const { store, actions } = useStore()
  const fileInput = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<ParsedBackup | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [pasting, setPasting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const lastExport = store.settings.lastExportAt
  const daysSinceExport = lastExport
    ? Math.floor((Date.now() - new Date(lastExport).getTime()) / 86_400_000)
    : null

  const exportNow = async () => {
    setError(null)
    try {
      const result = await exportBackup(store)
      if (result === 'cancelled') return
      actions.updateSettings({ lastExportAt: new Date().toISOString() })
      setMessage(
        result === 'shared'
          ? 'Backup generado: elegí dónde guardarlo en el diálogo del sistema.'
          : 'Backup descargado.',
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo exportar el backup.')
    }
  }

  /** Importar pegando el JSON: el mismo camino que el botón de copiar. */
  const importText = (text: string) => {
    setError(null)
    try {
      setPending(parseBackup(text))
      setPasting(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo leer el texto.')
    }
  }

  const copyToClipboard = async () => {
    try {
      await navigator.clipboard.writeText(serialize(store))
      actions.updateSettings({ lastExportAt: new Date().toISOString() })
      setMessage('Backup copiado al portapapeles.')
    } catch {
      setError('No se pudo copiar. Usá "Descargar backup".')
    }
  }

  const pickFile = async (file: File) => {
    setError(null)
    try {
      setPending(parseBackup(await file.text()))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo leer el archivo.')
    }
  }

  return (
    <>
      <div className="header">
        <div>
          <h1 className="header__title">Ajustes</h1>
          <div className="subtitle">
            CaFriend · {sync.state === 'off' ? 'datos guardados en este teléfono' : 'datos sincronizados'}
          </div>
        </div>
      </div>

      <SyncSection sync={sync} />

      <div className="section-label">Respaldo</div>

      {sync.state !== 'off' ? (
        // Con sync andando el backup sigue valiendo (el servidor es una sola
        // máquina), pero el aviso alarmista ya no corresponde.
        <div className="notice" style={{ marginBottom: 12 }}>
          Tus datos están en este dispositivo y en el servidor. Un export de vez en cuando igual conviene: el
          servidor es una máquina sola.
        </div>
      ) : daysSinceExport === null ? (
        <div className="notice notice--warn" style={{ marginBottom: 12 }}>
          Nunca exportaste. Los datos viven solo en este teléfono: si borrás los datos del navegador o cambiás de
          equipo, se pierden.
        </div>
      ) : (
        daysSinceExport > 30 && (
          <div className="notice notice--warn" style={{ marginBottom: 12 }}>
            Tu último backup es de hace {daysSinceExport} días. Conviene exportar de nuevo.
          </div>
        )
      )}

      <div className="card">
        <div style={{ marginBottom: 12 }}>
          <strong>
            {store.coffees.length} {store.coffees.length === 1 ? 'café' : 'cafés'}
          </strong>{' '}
          · {store.recipes.length} recetas
          {lastExport && (
            <div className="subtitle">Último export {relativeTime(lastExport)}</div>
          )}
        </div>
        <button type="button" className="btn btn--primary btn--block" onClick={() => void exportNow()}>
          ⬇ Exportar backup
        </button>
        <button type="button" className="btn btn--block" style={{ marginTop: 10 }} onClick={copyToClipboard}>
          Copiar JSON al portapapeles
        </button>

        <div className="section-label" style={{ marginTop: 18 }}>
          Importar
        </div>
        <button type="button" className="btn btn--block" onClick={() => fileInput.current?.click()}>
          ⬆ Desde un archivo
        </button>
        <button
          type="button"
          className="btn btn--block"
          style={{ marginTop: 10 }}
          onClick={() => setPasting(true)}
        >
          📋 Pegando el JSON
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void pickFile(file)
            e.target.value = ''
          }}
        />
      </div>

      {error && (
        <div className="issues" style={{ marginTop: 12 }}>
          {error}
        </div>
      )}
      {message && (
        <div className="notice" style={{ marginTop: 12 }}>
          {message}
        </div>
      )}

      <div className="section-label">Durante el brewing</div>
      <div className="card">
        <label className="switch">
          <span className="switch__text">
            Sonido
            <div className="switch__desc">Beeps en cada transición y cuenta regresiva</div>
          </span>
          <input
            type="checkbox"
            checked={store.settings.sound}
            onChange={(e) => actions.updateSettings({ sound: e.target.checked })}
          />
        </label>
        <label className="switch">
          <span className="switch__text">
            Vibración
            <div className="switch__desc">Patrón distinto para vertir y para esperar</div>
          </span>
          <input
            type="checkbox"
            checked={store.settings.haptics}
            onChange={(e) => actions.updateSettings({ haptics: e.target.checked })}
          />
        </label>
      </div>

      <div className="section-label">Cálculo</div>
      <div className="card">
        <label className="field" style={{ marginBottom: 0 }}>
          <span className="field__label">Absorción del café (ml por gramo)</span>
          <input
            className="input tnum"
            type="number"
            inputMode="decimal"
            step="0.1"
            min="0"
            max="4"
            value={store.settings.absorptionMlPerG}
            onChange={(e) => actions.updateSettings({ absorptionMlPerG: Number(e.target.value) })}
          />
          <span className="subtitle" style={{ display: 'block', marginTop: 8 }}>
            Cuánta agua retiene el lecho y no llega a la taza. 2.0 es el valor típico para V60. Solo afecta la
            conversión entre “agua total” y “ml en taza”.
          </span>
        </label>
      </div>

      <div className="section-label">Recetas</div>
      <button
        type="button"
        className="btn btn--block"
        onClick={() => {
          const existing = new Set(store.recipes.map((r) => r.name))
          const missing = seedRecipes().filter((r) => !existing.has(r.name))
          // Id nuevo: la de ejemplo pudo quedar renombrada con su id fijo, y
          // guardarla con el mismo id la pisaría.
          missing.forEach((r) => actions.saveRecipe({ ...r, id: newId() }))
          setMessage(
            missing.length ? `Restauradas: ${missing.map((r) => r.name).join(', ')}.` : 'Ya tenés las tres.',
          )
        }}
      >
        Restaurar recetas originales (Hoffmann, Rao, Kasuya)
      </button>

      <div className="subtitle" style={{ textAlign: 'center', margin: '28px 0 4px' }}>
        CaFriend · build {typeof __BUILD__ === 'string' ? __BUILD__ : 'dev'}
      </div>

      {pasting && <PasteSheet onClose={() => setPasting(false)} onSubmit={importText} />}

      {pending && (
        <ImportSheet
          parsed={pending}
          onClose={() => setPending(null)}
          onReplace={() => {
            actions.replaceStore(pending.store)
            setMessage('Datos reemplazados desde el backup.')
            setPending(null)
          }}
          onMerge={() => {
            actions.replaceStore(mergeStores(store, pending.store))
            setMessage('Backup fusionado con los datos actuales.')
            setPending(null)
          }}
        />
      )}
    </>
  )
}

/** Qué mostrar para cada estado del sync. */
const SYNC_LABEL: Record<SyncStatus['state'], string> = {
  off: 'Sin configurar',
  syncing: 'Sincronizando…',
  idle: 'Al día',
  pending: 'Cambios sin subir',
  error: 'Sin conexión al servidor',
}

/**
 * Sincronización con el servidor de casa.
 *
 * El token se guarda aparte del store (ver lib/sync.ts), así que no viaja en
 * los backups ni se sube al propio servidor.
 */
function SyncSection({ sync }: { sync: SyncStatus }) {
  const [editing, setEditing] = useState(false)
  const config = getSyncConfig()

  return (
    <>
      <div className="section-label" style={{ marginTop: 0 }}>
        Sincronización
      </div>

      <div className="card">
        <div style={{ marginBottom: config ? 12 : 0 }}>
          <strong>{SYNC_LABEL[sync.state]}</strong>
          {sync.state === 'error' && sync.error && <div className="subtitle">{sync.error}</div>}
          {sync.state !== 'off' && sync.lastSyncAt && (
            <div className="subtitle">Última sincronización {relativeTime(sync.lastSyncAt)}</div>
          )}
          {sync.state === 'off' && (
            <div className="subtitle">
              Los datos viven solo en este dispositivo. Conectalo al servidor de casa para compartirlos con tus
              otros equipos.
            </div>
          )}
          {sync.state === 'error' && (
            <div className="subtitle">
              La app funciona igual: los cambios quedan guardados acá y se suben solos cuando el servidor vuelva.
            </div>
          )}
        </div>

        {config ? (
          <>
            <button
              type="button"
              className="btn btn--block"
              disabled={sync.state === 'syncing'}
              onClick={sync.syncNow}
            >
              ↻ Sincronizar ahora
            </button>
            <div className="subtitle" style={{ marginTop: 8, wordBreak: 'break-all' }}>{config.url}</div>
            <button
              type="button"
              className="btn btn--ghost btn--block"
              style={{ marginTop: 10 }}
              onClick={() => setEditing(true)}
            >
              Cambiar servidor
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn btn--primary btn--block"
            style={{ marginTop: 12 }}
            onClick={() => setEditing(true)}
          >
            Conectar a un servidor
          </button>
        )}
      </div>

      {editing && (
        <SyncSheet
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false)
            sync.reload()
            sync.syncNow()
          }}
        />
      )}
    </>
  )
}

function SyncSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const existing = getSyncConfig()
  // Servida desde el propio servidor, la URL es su origen y no hay nada que
  // escribir: solo el token.
  const [url, setUrl] = useState(existing?.url ?? defaultSyncUrl())
  const [token, setToken] = useState(existing?.token ?? '')
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  const candidate = { url: cleanUrl(url), token: token.trim() }
  const ready = !!candidate.url && !!candidate.token

  const test = async () => {
    setTesting(true)
    setResult(null)
    setFailed(false)
    try {
      await ping(candidate)
      setResult('Conexión correcta.')
    } catch (e) {
      setFailed(true)
      setResult(e instanceof SyncError ? e.message : 'No se pudo conectar.')
    } finally {
      setTesting(false)
    }
  }

  return (
    <Sheet title="Servidor de sincronización" onClose={onClose}>
      <label className="field">
        <span className="field__label">Dirección</span>
        <input
          className="input"
          type="url"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="https://cafriend.gonzacarv.duckdns.org"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>

      <label className="field">
        <span className="field__label">Token</span>
        <input
          className="input"
          type="password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="el CAFRIEND_TOKEN del servidor"
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
      </label>

      <button type="button" className="btn btn--block" disabled={!ready || testing} onClick={() => void test()}>
        {testing ? 'Probando…' : 'Probar conexión'}
      </button>
      {result && (
        <div className={failed ? 'issues' : 'notice'} style={{ marginTop: 10 }}>
          {result}
        </div>
      )}

      <div className="row" style={{ marginTop: 14 }}>
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          Cancelar
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={!ready}
          onClick={() => {
            setSyncConfig(candidate)
            onSaved()
          }}
        >
          Guardar
        </button>
      </div>

      {existing && (
        <button
          type="button"
          className="btn btn--block"
          style={{ marginTop: 18 }}
          onClick={() => {
            setSyncConfig(null)
            onSaved()
          }}
        >
          Desconectar del servidor
        </button>
      )}
      {existing && (
        <div className="subtitle" style={{ marginTop: 8 }}>
          Los datos de este dispositivo quedan intactos; deja de subirlos y bajarlos.
        </div>
      )}
    </Sheet>
  )
}

/**
 * Importar pegando el texto. Es la contraparte de "copiar al portapapeles":
 * sin esto, copiar no servía para nada. Un textarea en vez de leer el
 * portapapeles directo porque esa lectura requiere permiso y en el WebView
 * suele estar bloqueada.
 */
function PasteSheet({ onClose, onSubmit }: { onClose: () => void; onSubmit: (text: string) => void }) {
  const [text, setText] = useState('')
  const [failed, setFailed] = useState(false)

  const pasteFromClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText()
      if (clip.trim()) return setText(clip)
      setFailed(true)
    } catch {
      setFailed(true)
    }
  }

  return (
    <Sheet title="Importar pegando el JSON" onClose={onClose}>
      <button type="button" className="btn btn--block" onClick={() => void pasteFromClipboard()}>
        Pegar del portapapeles
      </button>
      {failed && (
        <div className="subtitle" style={{ marginTop: 8 }}>
          No se pudo leer el portapapeles. Pegá el texto a mano en el recuadro.
        </div>
      )}

      <textarea
        className="textarea"
        style={{ marginTop: 12, minHeight: 160, fontFamily: 'monospace', fontSize: 12 }}
        value={text}
        placeholder='{ "schemaVersion": 2, "coffees": [ … ] }'
        aria-label="JSON del backup"
        onChange={(e) => setText(e.target.value)}
      />

      <div className="row" style={{ marginTop: 10 }}>
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          Cancelar
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={!text.trim()}
          onClick={() => onSubmit(text)}
        >
          Continuar
        </button>
      </div>
    </Sheet>
  )
}

function ImportSheet({
  parsed,
  onReplace,
  onMerge,
  onClose,
}: {
  parsed: ParsedBackup
  onReplace: () => void
  onMerge: () => void
  onClose: () => void
}) {
  const [confirmReplace, setConfirmReplace] = useState(false)

  return (
    <Sheet
      title="Importar backup"
      subtitle={`El archivo trae ${parsed.coffees} cafés y ${parsed.recipes} recetas.`}
      onClose={onClose}
    >
      <button type="button" className="btn btn--primary btn--block" onClick={onMerge}>
        Fusionar
      </button>
      <div className="subtitle" style={{ margin: '8px 0 18px' }}>
        Conserva lo que tenés y agrega lo del archivo. Si un café está en los dos lados, gana la versión modificada
        más recientemente.
      </div>

      <button
        type="button"
        className={`btn btn--block${confirmReplace ? ' btn--danger' : ''}`}
        onClick={() => (confirmReplace ? onReplace() : setConfirmReplace(true))}
      >
        {confirmReplace ? 'Confirmar: borrar todo y reemplazar' : 'Reemplazar todo'}
      </button>
      <div className="subtitle" style={{ marginTop: 8 }}>
        Borra los datos actuales de este teléfono y deja solo los del archivo.
      </div>
    </Sheet>
  )
}
