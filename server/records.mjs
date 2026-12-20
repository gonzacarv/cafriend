/**
 * Listas del store que el server nunca deja achicar.
 *
 * Los perfiles y las notas de shot no se borran: archivar un perfil le pone
 * `deletedAt` y una nota solo se edita. Así que un PUT que llega sin alguno de
 * esos registros no es un borrado, es un cliente que no los tiene: uno viejo
 * que no conoce el campo, o uno que leyó lo que dejó escrito una versión vieja
 * de la app. El 2026-12-20 una pestaña así subió `profiles: []` y el server se
 * quedó sin perfiles. Por eso se fusionan siempre, con el mismo criterio que el
 * cliente: gana el `updatedAt` más nuevo, y lo que está de un solo lado queda.
 */
export const KEPT_KEYS = ['profiles', 'shotNotes']

export function keepRecords(current, incoming) {
  const out = { ...incoming }
  for (const k of KEPT_KEYS) {
    const mine = Array.isArray(current?.[k]) ? current[k] : []
    const theirs = Array.isArray(incoming?.[k]) ? incoming[k] : []
    if (!mine.length && !(k in (incoming ?? {}))) continue
    const byId = new Map()
    for (const r of mine) if (r && typeof r.id === 'string') byId.set(r.id, r)
    for (const r of theirs) {
      if (!r || typeof r.id !== 'string') continue
      const had = byId.get(r.id)
      if (!had || (r.updatedAt ?? '') >= (had.updatedAt ?? '')) byId.set(r.id, r)
    }
    out[k] = [...byId.values()]
  }
  return out
}
