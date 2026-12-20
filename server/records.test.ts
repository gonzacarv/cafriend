import { describe, expect, it } from 'vitest'
// @ts-expect-error módulo JS del server, sin tipos
import { keepRecords } from './records.mjs'

const p = (id: string, updatedAt: string, extra = {}) => ({ id, updatedAt, ...extra })

describe('keepRecords', () => {
  it('un PUT con profiles: [] no borra los perfiles del server', () => {
    // Lo que pasó el 2026-12-20.
    const server = { profiles: [p('a', '1'), p('b', '1')], shotNotes: [p('s', '1')] }
    const out = keepRecords(server, { coffees: [], profiles: [], shotNotes: [] })
    expect(out.profiles.map((x: { id: string }) => x.id)).toEqual(['a', 'b'])
    expect(out.shotNotes).toHaveLength(1)
  })

  it('un cliente viejo que no conoce los campos tampoco', () => {
    const out = keepRecords({ profiles: [p('a', '1')] }, { coffees: [1] })
    expect(out).toEqual({ coffees: [1], profiles: [p('a', '1')] })
  })

  it('gana el más nuevo: archivar desde un cliente sí llega', () => {
    const out = keepRecords({ profiles: [p('a', '1')] }, { profiles: [p('a', '2', { deletedAt: '2' }), p('c', '1')] })
    expect(out.profiles).toEqual([p('a', '2', { deletedAt: '2' }), p('c', '1')])
  })

  it('no le pisa al server una versión más nueva con una vieja', () => {
    const out = keepRecords({ profiles: [p('a', '3', { x: 'nuevo' })] }, { profiles: [p('a', '2', { x: 'viejo' })] })
    expect(out.profiles[0].x).toBe('nuevo')
  })
})
