// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyStore } from '../store/persist'
import type { Coffee, Store } from '../store/schema'
import {
  SyncError,
  cleanUrl,
  fetchRemote,
  getLastRev,
  getSyncConfig,
  setSyncConfig,
  syncNow,
} from './sync'

const CFG = { url: 'https://cafriend.test', token: 'secreto' }

/** Un café mínimo, que es lo único que mira el merge además del id. */
function coffee(id: string, updatedAt: string, brand = id): Coffee {
  return {
    id,
    brand,
    type: '',
    countryCode: '',
    roastDate: '',
    status: 'active',
    createdAt: updatedAt,
    updatedAt,
    grind: {},
  }
}

function storeWith(...coffees: Coffee[]): Store {
  return { ...emptyStore(), coffees }
}

/**
 * Encola respuestas para los fetch que haga el test, en orden. Devuelve las
 * llamadas para poder inspeccionar qué se subió.
 */
function mockFetch(...responses: { status?: number; body?: unknown }[]) {
  const fetchMock = vi.fn(async () => {
    const next = responses.shift() ?? { status: 500 }
    return {
      ok: (next.status ?? 200) < 400,
      status: next.status ?? 200,
      json: async () => next.body,
    } as Response
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** El cuerpo del PUT que se hizo en la llamada `n` (0-based). */
function bodyOf(fetchMock: ReturnType<typeof mockFetch>, n: number): Store {
  const [, init] = fetchMock.mock.calls[n] as unknown as [string, RequestInit]
  return JSON.parse(init.body as string) as Store
}

beforeEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
  setSyncConfig(CFG)
})

describe('config', () => {
  it('completa el esquema y saca la barra final', () => {
    expect(cleanUrl('cafriend.casa/')).toBe('https://cafriend.casa')
    expect(cleanUrl(' http://10.11.12.50:8095 ')).toBe('http://10.11.12.50:8095')
    expect(cleanUrl('  ')).toBe('')
  })

  it('sin token no hay config, y borrarla limpia la revisión', () => {
    localStorage.setItem('cafriend.sync.rev', '7')
    setSyncConfig(null)
    expect(getSyncConfig()).toBeNull()
    expect(getLastRev()).toBe(-1)
  })
})

describe('fetchRemote', () => {
  it('distingue servidor vacío de store vacío', async () => {
    mockFetch({ body: { rev: 0, store: null } })
    expect(await fetchRemote(CFG)).toEqual({ rev: 0, store: null })
  })

  it('pasa lo que baja por normalize', async () => {
    // Un café sin id es basura y no tiene que entrar al store.
    mockFetch({ body: { rev: 3, store: { coffees: [{ brand: 'sin id' }], recipes: [] } } })
    const remote = await fetchRemote(CFG)
    expect(remote.store?.coffees).toEqual([])
    expect(remote.rev).toBe(3)
  })

  it('un token rechazado tiene mensaje propio', async () => {
    mockFetch({ status: 401 })
    await expect(fetchRemote(CFG)).rejects.toThrow(/token/i)
  })

  it('un fetch que falla es SyncError, no un error suelto', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network')
      }),
    )
    await expect(fetchRemote(CFG)).rejects.toBeInstanceOf(SyncError)
  })
})

describe('syncNow', () => {
  it('un servidor vacío se repuebla con el local', async () => {
    const local = storeWith(coffee('c1', '2026-01-01T00:00:00.000Z'))
    const f = mockFetch({ body: { rev: 0, store: null } }, { body: { rev: 1 } })

    const out = await syncNow(local, CFG)
    expect(out.changed).toBe(false)
    expect(out.rev).toBe(1)
    expect(bodyOf(f, 1).coffees).toHaveLength(1)
    expect(getLastRev()).toBe(1)
  })

  it('si el servidor sigue en la revisión que vimos, sube el local tal cual', async () => {
    // Este es el caso que propaga los borrados: el local ya no tiene c2, y
    // fusionar lo traería de vuelta.
    localStorage.setItem('cafriend.sync.rev', '4')
    const local = storeWith(coffee('c1', '2026-01-02T00:00:00.000Z'))
    const remoto = storeWith(
      coffee('c1', '2026-01-01T00:00:00.000Z'),
      coffee('c2', '2026-01-01T00:00:00.000Z'),
    )
    const f = mockFetch({ body: { rev: 4, store: remoto } }, { body: { rev: 5 } })

    const out = await syncNow(local, CFG)
    expect(out.store.coffees.map((c) => c.id)).toEqual(['c1'])
    expect(bodyOf(f, 1).coffees.map((c) => c.id)).toEqual(['c1'])
    expect(out.changed).toBe(false)
  })

  it('si la revisión cambió, fusiona y sube el resultado', async () => {
    localStorage.setItem('cafriend.sync.rev', '4')
    const local = storeWith(coffee('c1', '2026-01-03T00:00:00.000Z', 'local nuevo'))
    const remoto = storeWith(
      coffee('c1', '2026-01-01T00:00:00.000Z', 'remoto viejo'),
      coffee('c2', '2026-01-01T00:00:00.000Z', 'del otro teléfono'),
    )
    const f = mockFetch({ body: { rev: 9, store: remoto } }, { body: { rev: 10 } })

    const out = await syncNow(local, CFG)
    expect(out.changed).toBe(true)
    // Gana el updatedAt más nuevo, y lo que solo existe de un lado se conserva.
    expect(out.store.coffees.find((c) => c.id === 'c1')?.brand).toBe('local nuevo')
    expect(out.store.coffees.map((c) => c.id).sort()).toEqual(['c1', 'c2'])
    expect(bodyOf(f, 1).coffees).toHaveLength(2)
    expect(getLastRev()).toBe(10)
  })

  it('un 409 reintenta el ciclo completo una vez', async () => {
    const local = storeWith(coffee('c1', '2026-01-01T00:00:00.000Z'))
    const f = mockFetch(
      { body: { rev: 0, store: null } },
      { status: 409, body: { error: 'desactualizada' } },
      { body: { rev: 2, store: storeWith(coffee('c9', '2026-01-01T00:00:00.000Z')) } },
      { body: { rev: 3 } },
    )

    const out = await syncNow(local, CFG)
    expect(f).toHaveBeenCalledTimes(4)
    expect(out.rev).toBe(3)
    expect(out.store.coffees.map((c) => c.id).sort()).toEqual(['c1', 'c9'])
  })

  it('dos 409 seguidos fallan en vez de girar en falso', async () => {
    const f = mockFetch(
      { body: { rev: 0, store: null } },
      { status: 409 },
      { body: { rev: 1, store: null } },
      { status: 409 },
    )
    await expect(syncNow(emptyStore(), CFG)).rejects.toBeInstanceOf(SyncError)
    expect(f).toHaveBeenCalledTimes(4)
  })

  it('un servidor caído no toca la revisión guardada', async () => {
    localStorage.setItem('cafriend.sync.rev', '4')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('timeout')
      }),
    )
    await expect(syncNow(emptyStore(), CFG)).rejects.toBeInstanceOf(SyncError)
    expect(getLastRev()).toBe(4)
  })
})

describe('syncNow: recetas de ejemplo', () => {
  const names = (s: Store) => s.recipes.map((r) => r.name).sort()
  const mine = (name: string) => ({ ...emptyStore().recipes[0], id: `r-${name}`, name, updatedAt: '2026-08-17T20:00:00.000Z' })

  it('un teléfono nuevo adopta las recetas de la cuenta en vez de sumarle las suyas', async () => {
    // El bug: cada dispositivo nuevo agregaba otro juego de tres.
    const remote = { ...emptyStore(), recipes: [mine('Hoffmann'), mine('Rao'), mine('Mía')] }
    const fetchMock = mockFetch({ body: { rev: 9, store: remote } }, { body: { rev: 10 } })
    const out = await syncNow(emptyStore(), CFG)
    expect(names(out.store)).toEqual(['Hoffmann', 'Mía', 'Rao'])
    expect(names(bodyOf(fetchMock, 1))).toEqual(['Hoffmann', 'Mía', 'Rao'])
  })

  it('si el servidor ya tiene las de ejemplo, quedan una sola vez', async () => {
    mockFetch({ body: { rev: 9, store: emptyStore() } }, { body: { rev: 10 } })
    const out = await syncNow(emptyStore(), CFG)
    expect(names(out.store)).toEqual(['Hoffmann', 'Kasuya 4:6', 'Rao'])
  })

  it('una de ejemplo editada viaja como cualquier otra', async () => {
    const local = emptyStore()
    local.recipes[0] = { ...local.recipes[0], ratio: 16, updatedAt: '2026-12-19T10:00:00.000Z' }
    mockFetch({ body: { rev: 9, store: { ...emptyStore(), recipes: [mine('Mía')] } } }, { body: { rev: 10 } })
    const out = await syncNow(local, CFG)
    expect(out.store.recipes.map((r) => r.id).sort()).toEqual([local.recipes[0].id, 'r-Mía'].sort())
  })

  it('un servidor vacío recibe las de ejemplo', async () => {
    const fetchMock = mockFetch({ body: { rev: 0, store: null } }, { body: { rev: 1 } })
    await syncNow(emptyStore(), CFG)
    expect(bodyOf(fetchMock, 1).recipes).toHaveLength(3)
  })
})

describe('datos de una versión anterior de la app', () => {
  it('al leerlos se olvida la revisión, y el próximo sync fusiona en vez de pisar', async () => {
    // Lo que pasó el 2026-12-20: la versión vieja dejó el store sin perfiles y
    // anotó la revisión del server; la nueva le creyó y subió eso tal cual.
    const { load } = await import('../store/persist')
    localStorage.setItem('cafriend.v2', JSON.stringify({ schemaVersion: 2, coffees: [], recipes: [], brews: [] }))
    localStorage.setItem('cafriend.sync.rev', '130')
    load()
    expect(getLastRev()).toBe(-1)
  })

  it('los datos de la versión actual conservan la revisión', async () => {
    const { load, save, emptyStore: empty } = await import('../store/persist')
    save(empty())
    localStorage.setItem('cafriend.sync.rev', '130')
    load()
    expect(getLastRev()).toBe(130)
  })
})
