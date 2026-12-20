import { describe, expect, it } from 'vitest'
// @ts-expect-error módulo JS del server, sin tipos
import { archivedItems, canonical, localItems, phash, plan } from './profiles.mjs'

type Item = { state: string; action: string | null; actions: string[]; key: string; machineId: string | null }

const base = {
  label: 'Turbo',
  type: 'pro',
  description: 'Claros',
  temperature: 94,
  utility: false,
  phases: [
    {
      name: 'Extraction',
      phase: 'brew',
      valve: 1,
      duration: 30,
      temperature: 0,
      transition: { type: 'ease-out', duration: 2, adaptive: true },
      pump: { target: 'flow', pressure: 6, flow: 4 },
      targets: [{ type: 'volumetric', operator: 'gte', value: 45 }],
    },
  ],
}

const changed = { ...base, temperature: 93 }
const local = (recId: string, id: string | null, data = base) => ({ recId, id, data, hash: phash(data) })
const remote = (id: string, data = base, extra = {}) => ({ ...data, id, ...extra })
const states = (items: Item[]) => items.map((i) => i.state)
/** Archivados en la app: id de máquina → títulos. */
const archived = (...pairs: [string, string][]) =>
  new Map(pairs.map(([id, label]) => [id, new Set([label])]))

describe('canonical', () => {
  it('ignora el estado de la UI del firmware y redondea', () => {
    const a = canonical({ ...base, id: 'x', favorite: true, selected: true, temperature: 94.00001 })
    expect(a).not.toHaveProperty('id')
    expect(a).not.toHaveProperty('favorite')
    expect(a.temperature).toBe(94)
    expect(phash({ ...base, favorite: true })).toBe(phash(base))
  })

  it('codifica Off y Power como enteros, como el firmware', () => {
    const p = canonical({
      ...base,
      phases: [
        { ...base.phases[0], pump: { target: 'off' } },
        { ...base.phases[0], pump: { target: 'power', power: 55.4 } },
        { ...base.phases[0], pump: 100 },
      ],
    })
    expect(p.phases.map((f: { pump: unknown }) => f.pump)).toEqual([0, 55, 100])
  })
})

describe('plan', () => {
  it('igual en los dos lados: sincronizado, y lo anota en la base', () => {
    const b: Record<string, string> = {}
    const items = plan([local('a', 'm1')], [remote('m1')], b)
    expect(states(items)).toEqual(['synced'])
    expect(b.m1).toBe(phash(base))
  })

  it('distingue de qué lado vino el cambio', () => {
    const b = { m1: phash(base) }
    expect(states(plan([local('a', 'm1', changed)], [remote('m1')], { ...b }))).toEqual(['local'])
    expect(states(plan([local('a', 'm1')], [remote('m1', changed)], { ...b }))).toEqual(['remote'])
    const both = plan([local('a', 'm1', changed)], [remote('m1', { ...base, temperature: 90 })], { ...b })
    expect(states(both)).toEqual(['conflict'])
    expect(both[0].action).toBe('skip')
  })

  it('perfiles que existen de un solo lado', () => {
    const items = plan([local('a', null, changed)], [remote('m9', { ...base, label: 'Otro' })], {})
    expect(states(items).sort()).toEqual(['new-local', 'new-remote'])
  })

  it('vincula por título un perfil sin id', () => {
    const items = plan([local('a', null)], [remote('m1')], {})
    expect(states(items)).toEqual(['link'])
    expect(items[0].machineId).toBe('m1')
  })

  it('borrados: archivado acá → borrar en la máquina; borrado allá → archivar acá', () => {
    const b = { m1: phash(base), m2: phash(base) }
    const items = plan([local('b', 'm2')], [remote('m1')], b, archived(['m1', 'Turbo']))
    const byState = Object.fromEntries(items.map((i: Item) => [i.state, i.action]))
    expect(byState).toEqual({ 'deleted-remote': 'delete-local', 'deleted-local': 'delete-remote' })
  })

  it('no ofrece borrar el perfil seleccionado en la máquina', () => {
    const items = plan([], [remote('m1', base, { selected: true })], { m1: phash(base) }, archived(['m1', 'Turbo']))
    expect(items[0].state).toBe('deleted-local')
    expect(items[0].actions).not.toContain('delete-remote')
    expect(items[0].action).toBe('skip')
  })

  it('que la app no tenga un perfil no es un borrado: se ofrece traerlo', () => {
    // El incidente del 2026-12-20: el store quedó sin perfiles y el plan
    // propuso borrar de la máquina todos los que estaban en la base.
    const items = plan([], [remote('m1'), remote('m2')], { m1: phash(base), m2: phash(base) })
    expect(states(items)).toEqual(['new-remote', 'new-remote'])
    expect(items.map((i: Item) => i.action)).toEqual(['pull', 'pull'])
  })

  it('un archivado con el mismo id pero otro título no borra: la máquina reusa ids al renombrar', () => {
    const items = plan([], [remote('m1')], { m1: phash(base) }, archived(['m1', 'GonXa Light']))
    expect(states(items)).toEqual(['new-remote'])
  })

  it('sin máquina solo ve los cambios locales contra la base', () => {
    const items = plan([local('a', 'm1', changed), local('c', null)], null, { m1: phash(base) })
    expect(states(items)).toEqual(['local', 'new-local'])
  })

  it('las keys son estables entre el plan y el apply', () => {
    const items = plan([local('a', 'm1')], [remote('m2', { ...base, label: 'X' })], { m1: phash(base) })
    expect(items.map((i: Item) => i.key).sort()).toEqual(['local:a', 'machine:m2'])
  })
})

describe('archivedItems', () => {
  it('junta los títulos archivados por id de máquina', () => {
    const store = {
      profiles: [
        { id: 'a', machineId: 'm1', profile: base, updatedAt: '' },
        { id: 'b', machineId: 'm1', profile: { ...base, label: 'Viejo' }, updatedAt: '', deletedAt: '2026-12-01' },
        { id: 'c', profile: base, updatedAt: '', deletedAt: '2026-12-01' },
      ],
    }
    expect([...archivedItems(store).entries()].map(([k, v]) => [k, [...v]])).toEqual([['m1', ['Viejo']]])
  })
})

describe('localItems', () => {
  it('deja afuera los archivados', () => {
    const store = {
      profiles: [
        { id: 'a', machineId: 'm1', profile: base, updatedAt: '' },
        { id: 'b', machineId: 'm2', profile: base, updatedAt: '', deletedAt: '2026-12-01' },
      ],
    }
    expect(localItems(store).map((l: { recId: string }) => l.recId)).toEqual(['a'])
  })
})
