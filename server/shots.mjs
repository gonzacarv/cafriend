// ─────────────────────────────────────────────────────────────────────────────
// Copia del historial de shots de la GaggiMate.
//
// La máquina no tiene tarjeta SD: el historial vive en su flash y una
// actualización de firmware lo borra. Esto lo copia al server apenas aparece:
// cada minuto pregunta si está prendida y, si lo está, baja los shots
// terminados que todavía no tiene.
//
//   /data/shots/raw/<uid>.slog   el binario tal cual, la fuente de verdad
//   /data/shots/index.json       el resumen de cada uno, para listar rápido
//
// `uid` = `<epoch>-<id>`. El id solo no alcanza: después de la OTA vuelve a
// empezar de 0 y pisaría los shots viejos.
// ─────────────────────────────────────────────────────────────────────────────
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { localForm } from './machine.mjs'
import {
  SHOT_FLAG_COMPLETED,
  SHOT_FLAG_DELETED,
  SHOT_FLAG_HAS_NOTES,
  parseIndex,
  parseShot,
  seriesForChart,
  summarize,
} from './shotlog.mjs'

const POLL_MS = 60_000
const UID = /^\d+-\d+$/

export const shotUid = (epoch, id) => `${epoch}-${id}`

async function writeJson(file, value) {
  const tmp = `${file}.tmp`
  await writeFile(tmp, JSON.stringify(value), 'utf8')
  await rename(tmp, file)
}

const profileHash = (p) => createHash('sha1').update(JSON.stringify(p)).digest('hex').slice(0, 12)

/** Lo que la máquina guarda como notas: solo lo que tenga contenido. */
function cleanNotes(raw) {
  if (!raw || typeof raw !== 'object') return null
  const { tp: _tp, rid: _rid, id: _id, ...rest } = raw.notes && typeof raw.notes === 'object' ? raw.notes : raw
  const useful = Object.entries(rest).filter(([, v]) => v !== '' && v !== null && v !== 0 && v !== undefined)
  return useful.length ? Object.fromEntries(useful) : null
}

export function createShots({ dataDir, machine, log = console.log }) {
  const dir = join(dataDir, 'shots')
  const rawDir = join(dir, 'raw')
  const indexFile = join(dir, 'index.json')

  /** @type {{ shots: Record<string, any>, profiles: Record<string, any> }} */
  let db = { shots: {}, profiles: {} }
  const status = { online: false, checkedAt: null, error: null, lastNewAt: null }
  let running = null
  let timer = null

  async function load() {
    await mkdir(rawDir, { recursive: true })
    try {
      const parsed = JSON.parse(await readFile(indexFile, 'utf8'))
      db = { shots: parsed.shots ?? {}, profiles: parsed.profiles ?? {} }
    } catch {
      db = { shots: {}, profiles: {} }
    }
  }

  const save = () => writeJson(indexFile, db)

  /**
   * Guarda un shot nuevo. Lo usa el poller y también la migración del
   * respaldo viejo, que trae los .slog sueltos.
   */
  async function ingest(buf, { id, rating = 0, notes = null, profile = null } = {}) {
    const shot = parseShot(buf)
    const uid = shotUid(shot.epoch, id)
    if (db.shots[uid]) return null
    await writeFile(join(rawDir, `${uid}.slog`), buf)
    let pHash = null
    if (profile) {
      pHash = profileHash(profile)
      db.profiles[pHash] = profile
    }
    db.shots[uid] = { uid, id, rating, ...summarize(shot), machineNotes: cleanNotes(notes), profileHash: pHash }
    return uid
  }

  /** Una pasada contra la máquina. Si ya hay una en curso, devuelve esa. */
  function refresh() {
    running ??= machine
      .exclusive(async () => {
        status.checkedAt = new Date().toISOString()
        try {
          await machine.status()
        } catch (err) {
          status.online = false
          status.error = machine.why(err)
          return 0
        }
        status.online = true
        status.error = null

        const { entries } = parseIndex(await machine.historyIndex())
        const known = new Set(Object.values(db.shots).map((s) => shotUid(s.epoch, s.id)))
        const todo = entries.filter(
          (e) =>
            e.flags & SHOT_FLAG_COMPLETED && !(e.flags & SHOT_FLAG_DELETED) && !known.has(shotUid(e.epoch, e.id)),
        )
        if (!todo.length) return 0

        // Los perfiles y las notas van por WebSocket: una sola conexión para
        // todo el lote. Si falla, los shots se guardan igual, sin eso.
        let profiles = new Map()
        const notes = new Map()
        try {
          await machine.withSocket(async (request) => {
            const res = await request('req:profiles:list')
            profiles = new Map((res.profiles ?? []).map((p) => [p.id, localForm(p)]))
            for (const e of todo.filter((x) => x.flags & SHOT_FLAG_HAS_NOTES)) {
              notes.set(e.id, await request('req:history:notes:get', { id: String(e.id) }).catch(() => null))
            }
          })
        } catch (err) {
          log(`shots: sin perfiles ni notas (${machine.why(err)})`)
        }

        let added = 0
        for (const e of todo) {
          let buf
          try {
            buf = await machine.shotLog(e.id)
          } catch (err) {
            log(`shots: no se pudo bajar el #${e.id} (${machine.why(err)})`)
            continue
          }
          try {
            // La máquina conserva el id al renombrar un perfil: si hoy se llama
            // distinto que cuando se hizo el shot, no es el mismo perfil.
            const current = profiles.get(e.profileId)
            const uid = await ingest(buf, {
              id: e.id,
              rating: e.rating,
              notes: notes.get(e.id) ?? null,
              profile: current && current.label === e.profileName ? current : null,
            })
            if (uid) added++
          } catch (err) {
            log(`shots: el #${e.id} no se pudo leer (${err.message})`)
          }
        }
        if (added) {
          await save()
          status.lastNewAt = new Date().toISOString()
          log(`shots: ${added} nuevo(s), ${Object.keys(db.shots).length} en total`)
        }
        return added
      })
      .catch((err) => {
        status.error = machine.why(err)
        log(`shots: ${status.error}`)
        return 0
      })
      .finally(() => {
        running = null
      })
    return running
  }

  function list() {
    const shots = Object.values(db.shots).sort((a, b) => b.epoch - a.epoch || b.id - a.id)
    return { machine: { ...status, host: machine.host }, shots, profiles: db.profiles }
  }

  async function detail(uid) {
    if (!UID.test(uid) || !db.shots[uid]) return null
    const shot = parseShot(await readFile(join(rawDir, `${uid}.slog`)))
    const summary = db.shots[uid]
    return {
      shot: summary,
      profile: summary.profileHash ? (db.profiles[summary.profileHash] ?? null) : null,
      phases: shot.transitions,
      series: seriesForChart(shot),
    }
  }

  function start() {
    // El primer intento un rato después de arrancar, para no demorar el boot.
    setTimeout(() => void refresh(), 5_000)
    timer = setInterval(() => void refresh(), POLL_MS)
  }

  function stop() {
    if (timer) clearInterval(timer)
  }

  return { load, save, ingest, refresh, list, detail, start, stop }
}
