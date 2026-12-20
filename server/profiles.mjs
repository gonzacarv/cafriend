// ─────────────────────────────────────────────────────────────────────────────
// Sincronización de los perfiles de CaFriend con la GaggiMate.
//
// Port de sync.py del viejo gaggimate-editor. Cruza tres cosas:
//
//   local   los perfiles del store de CaFriend (store.profiles, sin archivados)
//   remote  los que tiene la máquina (req:profiles:list)
//   base    el hash de cada perfil en el último sync, por id de máquina
//
// y con eso sabe de qué lado vino cada cambio. Todas las comparaciones usan el
// hash de la forma canónica, nunca el JSON crudo: el firmware reescribe el
// perfil a su manera (enteros de bomba, defaults, redondeo) y un byte distinto
// no es un cambio.
//
// Lo que cambia se escribe en el mismo cafriend.json con rev + 1: los
// dispositivos lo fusionan como cualquier cambio de otro dispositivo.
// ─────────────────────────────────────────────────────────────────────────────
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { localForm } from './machine.mjs'

// ── forma canónica ───────────────────────────────────────────────────────────

const TRANSITIONS = ['instant', 'linear', 'ease-in', 'ease-out', 'ease-in-out']
const TARGET_TYPES = ['volumetric', 'pressure', 'flow', 'pumped', 'ratio']

const f3 = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0
}

/** Entero 0–100 (0 = Off, >0 = Power %) u objeto pressure/flow, como parseProfile del firmware. */
function pump(pu) {
  if (typeof pu === 'number') return Math.max(0, Math.min(100, Math.round(pu)))
  const o = pu && typeof pu === 'object' ? pu : {}
  if (o.target === 'off') return 0
  if (o.target === 'power') return Math.max(1, Math.min(100, Math.round(f3(o.power ?? 100))))
  return { target: o.target === 'pressure' ? 'pressure' : 'flow', pressure: f3(o.pressure), flow: f3(o.flow) }
}

/**
 * El perfil como lo guarda el firmware, sin id/favorite/selected. Es lo que
 * se compara y lo que se sube.
 */
export function canonical(p) {
  const src = p && typeof p === 'object' ? p : {}
  const out = {
    label: String(src.label ?? ''),
    type: String(src.type || 'pro'),
    description: String(src.description ?? ''),
    temperature: f3(src.temperature),
    utility: !!src.utility,
    phases: [],
  }
  if (f3(src.dose)) out.dose = f3(src.dose)
  for (const f of Array.isArray(src.phases) ? src.phases : []) {
    const t = f?.transition && typeof f.transition === 'object' ? f.transition : {}
    const ph = {
      name: String(f?.name ?? ''),
      phase: f?.phase === 'preinfusion' ? 'preinfusion' : 'brew',
      valve: f?.valve === 0 ? 0 : 1,
      duration: f3(f?.duration),
      temperature: f3(f?.temperature),
      transition: {
        type: TRANSITIONS.includes(t.type) ? t.type : 'instant',
        duration: f3(t.duration),
        adaptive: !!t.adaptive,
      },
      pump: pump(f?.pump),
    }
    if (t.target === 'volumetric' || t.target === 'pumped') ph.transition.target = t.target
    const targets = (Array.isArray(f?.targets) ? f.targets : [])
      .filter((x) => x && typeof x === 'object' && TARGET_TYPES.includes(x.type))
      .map((x) => ({ type: x.type, operator: (x.operator ?? 'gte') === 'gte' ? 'gte' : 'lte', value: f3(x.value) }))
    if (targets.length) ph.targets = targets
    out.phases.push(ph)
  }
  return out
}

/** JSON con las claves ordenadas, para que el hash no dependa del orden. */
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(value[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

export const phash = (p) => createHash('sha1').update(stable(canonical(p))).digest('hex').slice(0, 16)

// ── plan ─────────────────────────────────────────────────────────────────────

/** estado → [acción por defecto, acciones posibles] */
export const RULES = {
  synced: [null, []],
  local: ['push', ['push', 'pull', 'skip']],
  remote: ['pull', ['pull', 'push', 'skip']],
  conflict: ['skip', ['pull', 'push', 'skip']],
  link: ['pull', ['pull', 'push', 'skip']],
  'new-local': ['push', ['push', 'delete-local', 'skip']],
  'new-remote': ['pull', ['pull', 'delete-remote', 'skip']],
  'deleted-local': ['delete-remote', ['delete-remote', 'pull', 'skip']],
  'deleted-remote': ['delete-local', ['delete-local', 'push', 'skip']],
  unknown: [null, []],
}

/**
 * @typedef {{ recId: string, id: string|null, data: object, hash: string }} Local
 * @typedef {{ id: string, label?: string, selected?: boolean }} Remote
 */

function item(state, { l = null, r = null, id = null } = {}) {
  const [action, actions] = RULES[state]
  const machineId = id ?? r?.id ?? l?.id ?? null
  return {
    key: l ? `local:${l.recId}` : `machine:${machineId}`,
    state,
    action,
    actions: [...actions],
    localId: l?.recId ?? null,
    machineId,
    label: (l ? l.data : r)?.label ?? '',
    selected: !!r?.selected,
    _l: l,
    _r: r,
  }
}

function pair(l, r, b, id = null) {
  const rh = phash(r)
  if (l.hash === rh) return item('synced', { l, r, id })
  if (b == null) return item('conflict', { l, r, id })
  if (l.hash === b) return item('remote', { l, r, id })
  if (rh === b) return item('local', { l, r, id })
  return item('conflict', { l, r, id })
}

/**
 * `remote = null` si la máquina no contesta: solo se detectan cambios locales
 * contra la base. Actualiza `base` en el lugar para los pares que ya
 * coinciden, y poda los ids que ya no existen en ningún lado.
 *
 * @param {Local[]} local
 * @param {Remote[]|null} remote
 * @param {Record<string,string>} base
 * @param {Map<string, Set<string>>} [archived] id de máquina → títulos de los
 *   perfiles archivados en la app con ese id (ver `archivedItems`)
 */
export function plan(local, remote, base, archived = new Map()) {
  // Borrar de la máquina solo si en la app hay un archivado explícito de ESE
  // perfil: mismo id y mismo título (la máquina reusa ids al renombrar). Que la
  // app simplemente no lo tenga no es un borrado. El 2026-12-20 un store que
  // quedó sin perfiles por un bug hizo que el plan propusiera borrar los seis,
  // y se borraron cinco.
  const archivedHere = (id, label) => {
    const labels = archived.get(id)
    return !!labels && (label === undefined || labels.has(label))
  }
  const items = []
  const ids = new Set()
  // Dos perfiles locales con el mismo id de máquina: el segundo cuenta como nuevo.
  for (const l of local) {
    if (l.id && ids.has(l.id)) l.id = null
    else if (l.id) ids.add(l.id)
  }

  if (remote === null) {
    for (const l of local) {
      const b = l.id ? base[l.id] : undefined
      if (!l.id) items.push(item('new-local', { l }))
      else if (b == null) items.push(item('unknown', { l }))
      else items.push(item(l.hash === b ? 'synced' : 'local', { l }))
    }
    for (const id of Object.keys(base)) {
      if (!ids.has(id) && archivedHere(id)) items.push(item('deleted-local', { r: { id, label: id }, id }))
    }
    return items
  }

  const rmap = new Map(remote.map((r) => [r.id, r]))
  const matched = new Set()
  for (const l of local) {
    if (!l.id) continue
    const r = rmap.get(l.id)
    const b = base[l.id]
    let it
    if (r) {
      matched.add(r.id)
      it = pair(l, r, b)
    } else if (b != null) {
      it = item('deleted-remote', { l })
      // Si además cambió acá, borrarlo perdería esos cambios: que decida el usuario.
      if (l.hash !== b) it.action = 'skip'
    } else {
      it = item('new-local', { l })
    }
    items.push(it)
  }

  // Sin id: se vincula por título si hay un único candidato libre.
  for (const l of local) {
    if (l.id) continue
    const cands = remote.filter(
      (r) => !matched.has(r.id) && !ids.has(r.id) && (r.label ?? '') === (l.data?.label ?? ''),
    )
    if (cands.length === 1) {
      const r = cands[0]
      matched.add(r.id)
      let it = pair(l, r, null, r.id)
      if (it.state === 'synced') it = item('link', { l, r, id: r.id })
      items.push(it)
    } else {
      items.push(item('new-local', { l }))
    }
  }

  for (const r of remote) {
    if (matched.has(r.id)) continue
    const b = base[r.id]
    if (b == null || !archivedHere(r.id, r.label ?? '')) {
      items.push(item('new-remote', { r }))
    } else {
      const it = item('deleted-local', { r })
      if (phash(r) !== b) it.action = 'skip'
      items.push(it)
    }
  }

  for (const it of items) {
    // El firmware quedaría apuntando a un perfil inexistente.
    if (it.selected && it.actions.includes('delete-remote')) {
      it.actions = it.actions.filter((a) => a !== 'delete-remote')
      if (it.action === 'delete-remote') it.action = 'skip'
    }
    if (it.state === 'synced') base[it.machineId] = it._l.hash
  }
  const live = new Set([...remote.map((r) => r.id), ...ids])
  for (const id of Object.keys(base)) if (!live.has(id)) delete base[id]
  return items
}

export const publicItem = (it) => Object.fromEntries(Object.entries(it).filter(([k]) => !k.startsWith('_')))

/** Los perfiles del store que participan del sync: los archivados no. */
export function localItems(store) {
  const profiles = Array.isArray(store?.profiles) ? store.profiles : []
  return profiles
    .filter((p) => p && typeof p.id === 'string' && !p.deletedAt && p.profile && typeof p.profile === 'object')
    .map((p) => ({ recId: p.id, id: p.machineId || null, data: p.profile, hash: phash(p.profile) }))
}

/** Id de máquina → títulos de los perfiles archivados en la app con ese id. */
export function archivedItems(store) {
  const out = new Map()
  for (const p of Array.isArray(store?.profiles) ? store.profiles : []) {
    if (!p?.deletedAt || !p.machineId) continue
    if (!out.has(p.machineId)) out.set(p.machineId, new Set())
    out.get(p.machineId).add(p.profile?.label ?? '')
  }
  return out
}

// ── servicio ─────────────────────────────────────────────────────────────────

/**
 * @param {{ dataDir: string, machine: ReturnType<import('./machine.mjs').createMachine>,
 *           store: { withLock: <T>(fn: () => Promise<T>) => Promise<T>, read: () => Promise<any>, write: (s: any) => Promise<number> },
 *           log?: (msg: string) => void }} deps
 */
export function createProfileSync({ dataDir, machine, store, log = console.log }) {
  const dir = join(dataDir, 'gaggimate')
  const baseFile = join(dir, 'profile-base.json')
  /** La última lista de la máquina, para recalcular sin volver a preguntarle. */
  const cache = { remote: null, checkedAt: null, error: null }

  async function loadBase() {
    try {
      const parsed = JSON.parse(await readFile(baseFile, 'utf8'))
      return parsed && typeof parsed.base === 'object' ? parsed.base : {}
    } catch {
      return {}
    }
  }

  async function saveBase(base) {
    await mkdir(dir, { recursive: true })
    const tmp = `${baseFile}.tmp`
    await writeFile(tmp, JSON.stringify({ base }, null, 2), 'utf8')
    await rename(tmp, baseFile)
  }

  async function fetchRemote() {
    try {
      const res = await machine.exclusive(() => machine.withSocket((request) => request('req:profiles:list')))
      cache.remote = res.profiles ?? []
      cache.error = null
    } catch (err) {
      cache.remote = null
      cache.error = machine.why(err)
    }
    cache.checkedAt = new Date().toISOString()
  }

  /** `fresh = false` reusa la última lista de la máquina: para badges que no golpean el ESP32. */
  async function status(fresh = true) {
    if (fresh || !cache.checkedAt) await fetchRemote()
    const base = await loadBase()
    const current = await store.read()
    const items = plan(localItems(current), cache.remote, base, archivedItems(current))
    if (cache.remote) await saveBase(base)
    return {
      online: cache.remote !== null,
      checkedAt: cache.checkedAt,
      error: cache.error,
      items: items.map(publicItem),
    }
  }

  /**
   * Recalcula el plan contra la máquina y aplica lo pedido. Si el estado de un
   * perfil cambió desde que el usuario vio el plan, esa acción se rechaza.
   *
   * @param {Record<string,string>} choices key → acción
   */
  async function apply(choices) {
    return store.withLock(() =>
      machine.exclusive(() =>
        machine.withSocket(async (request) => {
          const current = await store.read()
          const next = { ...current, profiles: [...(current.profiles ?? [])] }
          const base = await loadBase()
          const remote = (await request('req:profiles:list')).profiles ?? []
          const items = plan(localItems(next), remote, base, archivedItems(next))
          const now = new Date().toISOString()
          const results = []
          let changed = false

          const update = (recId, patch) => {
            next.profiles = next.profiles.map((p) => (p.id === recId ? { ...p, ...patch, updatedAt: now } : p))
            changed = true
          }

          for (const it of items) {
            const act = choices?.[it.key]
            if (!act || act === 'skip') continue
            const res = { key: it.key, label: it.label, action: act, ok: true }
            try {
              if (!it.actions.includes(act)) throw new Error('la acción ya no aplica (el estado cambió)')
              const l = it._l
              const r = it._r
              if (act === 'push') {
                const payload = canonical(l.data)
                if (it.machineId) payload.id = it.machineId
                const saved = (await request('req:profiles:save', { profile: payload })).profile
                update(l.recId, { machineId: saved.id, profile: localForm(saved) })
                base[saved.id] = phash(saved)
              } else if (act === 'pull') {
                if (l) {
                  update(l.recId, { machineId: r.id, profile: localForm(r) })
                } else {
                  next.profiles.push({
                    id: randomUUID(),
                    machineId: r.id,
                    profile: localForm(r),
                    createdAt: now,
                    updatedAt: now,
                  })
                  changed = true
                }
                base[r.id] = phash(r)
              } else if (act === 'delete-remote') {
                await request('req:profiles:delete', { id: it.machineId })
                delete base[it.machineId]
              } else if (act === 'delete-local') {
                // Nada se borra: queda archivado y se restaura desde la app.
                update(l.recId, { deletedAt: now })
                if (it.machineId) delete base[it.machineId]
              }
            } catch (err) {
              res.ok = false
              res.error = machine.why(err)
            }
            results.push(res)
          }

          const rev = changed ? await store.write(next) : null
          await saveBase(base)
          cache.remote = (await request('req:profiles:list')).profiles ?? []
          cache.checkedAt = new Date().toISOString()
          cache.error = null
          if (results.length) {
            log(`perfiles: ${results.map((x) => `${x.action} ${x.label}${x.ok ? '' : ` ✗ ${x.error}`}`).join(' · ')}`)
          }
          return { results, rev }
        }),
      ),
    )
  }

  return { status, apply }
}
