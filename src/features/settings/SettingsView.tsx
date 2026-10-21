import { useRef, useState } from 'react'
import { useStore } from '../../store/useStore'
import { exportBackup, mergeStores, parseBackup, serialize, type ParsedBackup } from '../../lib/backup'
import { relativeTime } from '../../lib/format'
import { Sheet } from '../../ui/Sheet'
import { seedRecipes } from '../../store/seed'

export function SettingsView() {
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
          <div className="subtitle">CaFriend · datos guardados en este teléfono</div>
        </div>
      </div>

      <div className="section-label" style={{ marginTop: 0 }}>
        Respaldo
      </div>

      {daysSinceExport === null ? (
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
          missing.forEach(actions.saveRecipe)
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
