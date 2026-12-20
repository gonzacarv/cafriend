import { useState } from 'react'
import { Sheet } from '../../ui/Sheet'
import { flagEmoji, countryName } from '../../lib/flags'
import { formatDate, formatDateTime, grams, relativeTime, restLabel } from '../../lib/format'
import { useStore } from '../../store/useStore'
import { CoffeeShots } from '../machine/CoffeeShots'
import {
  MAX_RATIO,
  MIN_RATIO,
  type BrewMethod,
  type Brew,
  type Coffee,
  type GrindEntry,
} from '../../store/schema'

/**
 * Ficha del café. Dos pestañas porque son dos usos distintos del mismo café y
 * no comparten nada: el molinillo para espresso vive en otro número que el de
 * filtrado, y el ratio solo tiene sentido en filtrado.
 */
export function CoffeeDetail({
  coffee,
  onEdit,
  onAdjust,
  onClose,
}: {
  coffee: Coffee
  onEdit: () => void
  onAdjust: (method: BrewMethod) => void
  onClose: () => void
}) {
  const { store, actions } = useStore()
  const [tab, setTab] = useState<BrewMethod>('espresso')
  const [confirmDelete, setConfirmDelete] = useState(false)

  const readOnly = coffee.status === 'finished'
  const name = [coffee.brand, coffee.type].filter(Boolean).join(' · ')
  const rest = restLabel(coffee.roastDate)
  const brews = store.brews.filter((b) => b.coffeeId === coffee.id)

  return (
    <Sheet
      title={`${flagEmoji(coffee.countryCode)} ${name}`}
      subtitle={
        <>
          {coffee.countryCode && `${countryName(coffee.countryCode)} · `}
          {coffee.roastDate
            ? `tostado el ${formatDate(coffee.roastDate)}${rest ? ` (${rest})` : ''}`
            : 'sin fecha de tueste'}
          {coffee.finishedAt && ` · finalizado ${relativeTime(coffee.finishedAt)}`}
        </>
      }
      onClose={onClose}
    >
      {!readOnly && (
        <button type="button" className="btn btn--block" style={{ marginBottom: 14 }} onClick={onEdit}>
          Editar datos del café
        </button>
      )}

      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          className="tabs__item"
          aria-selected={tab === 'espresso'}
          onClick={() => setTab('espresso')}
        >
          ☕ Espresso
        </button>
        <button
          type="button"
          role="tab"
          className="tabs__item"
          aria-selected={tab === 'v60'}
          onClick={() => setTab('v60')}
        >
          🌀 Filtrado
        </button>
      </div>

      {tab === 'v60' && <FilterRatio coffee={coffee} readOnly={readOnly} />}

      <GrindSection
        coffee={coffee}
        method={tab}
        readOnly={readOnly}
        onAdjust={() => onAdjust(tab)}
      />

      {tab === 'espresso' && <CoffeeShots coffee={coffee} />}

      {tab === 'v60' && <BrewHistory brews={brews} onDelete={actions.deleteBrew} />}

      <div className="section-label">Café</div>
      {readOnly ? (
        <button type="button" className="btn btn--block" onClick={() => actions.reactivateCoffee(coffee.id)}>
          Reactivar — volvió a haber stock
        </button>
      ) : (
        <button
          type="button"
          className="btn btn--block"
          onClick={() => {
            actions.finishCoffee(coffee.id)
            onClose()
          }}
        >
          Se me acabó — pasar a Finalizados
        </button>
      )}

      <button
        type="button"
        className="btn btn--block btn--danger btn--ghost"
        style={{ marginTop: 10 }}
        onClick={() => {
          if (!confirmDelete) return setConfirmDelete(true)
          actions.deleteCoffee(coffee.id)
          onClose()
        }}
      >
        {confirmDelete ? 'Tocá de nuevo para borrar definitivamente' : 'Borrar café y su historial'}
      </button>
    </Sheet>
  )
}

/**
 * Ratio preferido del café para filtrado.
 *
 * Se fija a mano acá o desde el resumen de una preparación, nunca de forma
 * automática: durante una escalera de ratios uno prepara tazas que todavía no
 * juzgó, y guardar la última dejaría como preferida la que vino al final.
 */
function FilterRatio({ coffee, readOnly }: { coffee: Coffee; readOnly: boolean }) {
  const { actions } = useStore()
  const ratio = coffee.filterRatio

  const bump = (delta: number) =>
    actions.setFilterRatio(
      coffee.id,
      Math.min(MAX_RATIO, Math.max(MIN_RATIO, Math.round(((ratio ?? 15) + delta) * 10) / 10)),
    )

  return (
    <>
      <div className="section-label">Ratio preferido</div>
      {ratio === undefined ? (
        <div className="notice">
          Sin ratio definido: al preparar se usa el de la receta.
          {!readOnly && (
            <button
              type="button"
              className="btn btn--block"
              style={{ marginTop: 10 }}
              onClick={() => actions.setFilterRatio(coffee.id, 15)}
            >
              Empezar en 1:15
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="ratio-row">
            <button
              type="button"
              className="btn btn--icon"
              aria-label="Menos ratio"
              disabled={readOnly}
              onClick={() => bump(-0.5)}
            >
              −
            </button>
            <div className="ratio-row__value">
              <span className="tnum">1:{Number(ratio.toFixed(1))}</span>
              <div className="spec__label">
                {ratio < 15 ? 'más intenso' : ratio > 16 ? 'más liviano' : 'equilibrado'}
              </div>
            </div>
            <button
              type="button"
              className="btn btn--icon"
              aria-label="Más ratio"
              disabled={readOnly}
              onClick={() => bump(0.5)}
            >
              +
            </button>
          </div>
          {!readOnly && (
            <button
              type="button"
              className="btn btn--block btn--ghost"
              style={{ marginTop: 8 }}
              onClick={() => actions.setFilterRatio(coffee.id, undefined)}
            >
              Quitar el ratio preferido
            </button>
          )}
        </>
      )}
    </>
  )
}

function GrindSection({
  coffee,
  method,
  readOnly,
  onAdjust,
}: {
  coffee: Coffee
  method: BrewMethod
  readOnly: boolean
  onAdjust: () => void
}) {
  const { actions } = useStore()
  const history = coffee.grind[method]?.history ?? []

  return (
    <>
      <div className="section-label">Historial de molienda ({history.length})</div>

      {!readOnly && (
        <button type="button" className="btn btn--primary btn--block" style={{ marginBottom: 12 }} onClick={onAdjust}>
          {history.length === 0 ? 'Cargar setting' : 'Cambiar setting'}
        </button>
      )}

      {history.length === 0 ? (
        <div className="notice">
          Todavía no registraste ningún setting de {method === 'espresso' ? 'espresso' : 'filtrado'} para este café.
        </div>
      ) : (
        <div>
          {history.map((entry, i) => (
            <HistoryRow
              key={entry.id}
              entry={entry}
              previous={history[i + 1]}
              readOnly={readOnly}
              onDelete={() => actions.deleteGrindEntry(coffee.id, method, entry.id)}
              onEditNote={(note) => actions.updateGrindEntry(coffee.id, method, entry.id, { note })}
            />
          ))}
        </div>
      )}
    </>
  )
}

/** Las preparaciones de este café, para comparar ratios y moliendas. */
function BrewHistory({ brews, onDelete }: { brews: Brew[]; onDelete: (id: string) => void }) {
  if (brews.length === 0) {
    return (
      <>
        <div className="section-label">Preparaciones</div>
        <div className="notice">
          Las preparaciones que hagas con este café quedan acá, con su ratio y su puntaje.
        </div>
      </>
    )
  }

  return (
    <>
      <div className="section-label">Preparaciones ({brews.length})</div>
      {brews.map((b) => (
        <div className="history__item" key={b.id}>
          <div className="history__value tnum" style={{ fontSize: 17 }}>
            1:{Number(b.ratio.toFixed(1))}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="history__when">
              {b.recipeName} · {grams(b.dose)} g
              {b.grind !== undefined && ` · molienda ${b.grind}`} · {formatDateTime(b.at)}
            </div>
            {b.note && <div className="history__note">{b.note}</div>}
          </div>
          {b.score !== undefined && <div className="brew-score tnum">{b.score}</div>}
          <button
            type="button"
            className="btn btn--icon btn--ghost"
            aria-label="Borrar preparación"
            onClick={() => onDelete(b.id)}
          >
            ✕
          </button>
        </div>
      ))}
    </>
  )
}

function HistoryRow({
  entry,
  previous,
  readOnly,
  onDelete,
  onEditNote,
}: {
  entry: GrindEntry
  previous?: GrindEntry
  readOnly: boolean
  onDelete: () => void
  onEditNote: (note: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState(entry.note ?? '')
  const delta = previous ? entry.value - previous.value : null

  // Menor número = más fino. La flecha describe el cambio, no el signo.
  const deltaClass = delta === null || delta === 0 ? 'delta--same' : delta < 0 ? 'delta--finer' : 'delta--coarser'
  const deltaText =
    delta === null ? 'inicial' : delta === 0 ? '=' : `${delta < 0 ? '↓' : '↑'} ${Math.abs(delta)}`

  return (
    <div className="history__item">
      <div className="history__value tnum">{entry.value}</div>
      <div className={`history__delta ${deltaClass}`}>{deltaText}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="history__when">
          {relativeTime(entry.at)} · {formatDateTime(entry.at)}
        </div>
        {editing ? (
          <div className="row" style={{ marginTop: 6 }}>
            <input className="input" value={note} autoFocus onChange={(e) => setNote(e.target.value)} />
            <button
              type="button"
              className="btn btn--icon"
              style={{ flex: '0 0 auto' }}
              onClick={() => {
                onEditNote(note.trim())
                setEditing(false)
              }}
            >
              OK
            </button>
          </div>
        ) : (
          entry.note && <div className="history__note">{entry.note}</div>
        )}
      </div>
      {!readOnly && !editing && (
        <div style={{ display: 'flex', gap: 4 }}>
          <button type="button" className="btn btn--icon btn--ghost" aria-label="Editar nota" onClick={() => setEditing(true)}>
            ✎
          </button>
          <button type="button" className="btn btn--icon btn--ghost" aria-label="Borrar entrada" onClick={onDelete}>
            ✕
          </button>
        </div>
      )}
    </div>
  )
}
