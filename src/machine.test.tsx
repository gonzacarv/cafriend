// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
// @ts-expect-error módulo JS del server, sin tipos
import { parseShot, seriesForChart, summarize } from '../server/shotlog.mjs'
import App from './App'
import { StoreProvider } from './store/useStore'

const renderApp = () =>
  render(
    <StoreProvider>
      <App />
    </StoreProvider>,
  )

const goToMachine = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: /Cafetera/ }))

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Cafetera → Perfiles', () => {
  it('crea, edita, archiva y restaura un perfil sin servidor', async () => {
    const user = userEvent.setup()
    renderApp()
    await goToMachine(user)
    await user.click(screen.getByRole('tab', { name: 'Perfiles' }))
    expect(screen.getByText('No hay perfiles en la app.')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '+ Perfil' }))
    const title = screen.getByLabelText('Título')
    await user.clear(title)
    await user.type(title, 'Café largo')
    // La pantalla de la cafetera no tiene tildes.
    expect(screen.getByText(/no tiene tildes ni ñ/)).toBeTruthy()
    await user.clear(title)
    await user.type(title, 'Largo')
    await user.click(screen.getByRole('button', { name: '+ Extracción' }))
    expect(screen.getByText('Fases (3)')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Guardar' }))

    expect(screen.getByText('Largo')).toBeTruthy()
    expect(screen.getByText(/3 fases/)).toBeTruthy()
    expect(screen.getByText(/sin subir/)).toBeTruthy()

    await user.click(screen.getByText('Largo'))
    await user.click(screen.getByRole('button', { name: 'Archivar perfil' }))
    await user.click(screen.getByRole('button', { name: /Tocá de nuevo/ }))
    expect(screen.queryByText('Largo')).toBeNull()

    await user.click(screen.getByRole('button', { name: /Archivados \(1\)/ }))
    await user.click(screen.getByRole('button', { name: 'Restaurar' }))
    expect(screen.getByText(/3 fases/)).toBeTruthy()
  })
})

describe('Cafetera → Shots', () => {
  const fixture = (n: string) => readFileSync(join(__dirname, '../server/fixtures', `${n}.slog`))
  const turbo = {
    label: 'Turbo',
    type: 'pro',
    description: 'Claros - Gruesa - 15-20 s - 1:2.5',
    temperature: 94,
    utility: false,
    phases: [
      {
        name: 'Fill',
        phase: 'preinfusion',
        valve: 1,
        duration: 6,
        temperature: 0,
        transition: { type: 'ease-out', duration: 2, adaptive: true },
        pump: { target: 'flow', pressure: 3, flow: 6 },
        targets: [{ type: 'pressure', operator: 'gte', value: 2 }],
      },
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
  const parsed = parseShot(fixture('000124'))
  const shot = { uid: '1797711455-124', id: 124, rating: 0, machineNotes: null, profileHash: 'h1', ...summarize(parsed) }

  const mockServer = () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname
      const body = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
      if (path === '/store' && init?.method === 'PUT') return body({ rev: 1 })
      if (path === '/store') return body({ rev: 0, store: null })
      if (path === '/shots') {
        return body({
          machine: { online: false, checkedAt: new Date().toISOString(), error: null, lastNewAt: null, host: 'x' },
          shots: [shot],
          profiles: { h1: turbo },
        })
      }
      if (path.startsWith('/shots/')) {
        return body({ shot, profile: turbo, phases: parsed.transitions, series: seriesForChart(parsed) })
      }
      if (path.startsWith('/machine/profiles/plan')) return body({ online: false, checkedAt: null, error: null, items: [] })
      return new Response('{}', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)
    localStorage.setItem('cafriend.sync', JSON.stringify({ url: 'https://srv.test', token: 't' }))
  }

  it('lista el shot con su diagnóstico y guarda café, molienda y sabor', async () => {
    mockServer()
    // Un café al que se le tocó el molino un minuto después del shot (17:18).
    const t = '2026-12-19T20:18:15.000Z'
    localStorage.setItem(
      'cafriend.v2',
      JSON.stringify({
        coffees: [
          {
            id: 'moto',
            brand: 'La Motofeca',
            type: 'Bourbon rosado',
            countryCode: 'CO',
            roastDate: '',
            status: 'active',
            createdAt: t,
            updatedAt: t,
            grind: {
              espresso: {
                current: 37,
                history: [
                  { id: 'g2', value: 37, at: t },
                  { id: 'g1', value: 35, at: '2026-11-09T21:49:00.000Z' },
                ],
              },
            },
          },
        ],
      }),
    )

    const user = userEvent.setup()
    renderApp()
    await goToMachine(user)

    const row = await screen.findByRole('button', { name: /Turbo · 45,2 g · 1:2,5/ })
    expect(within(row).getByText('23,8 s')).toBeTruthy()
    expect(within(row).getByText('↑ más grueso')).toBeTruthy()
    expect(within(row).getByText('¿Qué café?')).toBeTruthy()

    await user.click(row)
    expect(screen.getByText('Molé más grueso')).toBeTruthy()
    expect(screen.getByText(/pegada al límite de 6 bar/)).toBeTruthy()
    // Sugiere el café y la molienda vigente ANTES del shot, no la de después.
    expect((screen.getByLabelText('Café') as HTMLSelectElement).value).toBe('moto')
    expect((screen.getByLabelText('Molienda') as HTMLInputElement).value).toBe('35')
    await waitFor(() => expect(screen.getByRole('img', { name: /Presión, flujo y peso/ })).toBeTruthy())

    // El sabor manda.
    await user.click(screen.getByRole('button', { name: 'Ácido' }))
    expect(screen.getByText('Molé más fino')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '4 de 5' }))
    await user.click(screen.getByRole('button', { name: 'Guardar' }))

    const stored = JSON.parse(localStorage.getItem('cafriend.v2')!)
    expect(stored.shotNotes).toEqual([
      expect.objectContaining({ id: '1797711455-124', coffeeId: 'moto', grind: 35, taste: 'sour', score: 4 }),
    ])
  })

  it('sin servidor explica de dónde salen los shots', async () => {
    const user = userEvent.setup()
    renderApp()
    await goToMachine(user)
    expect(screen.getByText(/Los shots los copia el servidor de casa/)).toBeTruthy()
  })
})

describe('Cafetera → Sincronizar', () => {
  it('borrar de la cafetera nunca sale de un solo toque', async () => {
    const posts: unknown[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const path = new URL(url).pathname
        const body = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
        if (path === '/store' && init?.method === 'PUT') return body({ rev: 1 })
        if (path === '/store') return body({ rev: 0, store: null })
        if (path === '/shots') return body({ machine: null, shots: [], profiles: {} })
        if (path === '/machine/profiles/apply') {
          posts.push(JSON.parse(init?.body as string))
          return body({ results: [], rev: 2 })
        }
        if (path.startsWith('/machine/profiles/plan')) {
          return body({
            online: true,
            checkedAt: new Date().toISOString(),
            error: null,
            items: [
              {
                key: 'machine:m1',
                state: 'deleted-local',
                action: 'delete-remote',
                actions: ['delete-remote', 'pull', 'skip'],
                localId: null,
                machineId: 'm1',
                label: 'Oscuro',
                selected: false,
              },
            ],
          })
        }
        return new Response('{}', { status: 404 })
      }),
    )
    localStorage.setItem('cafriend.sync', JSON.stringify({ url: 'https://srv.test', token: 't' }))

    const user = userEvent.setup()
    renderApp()
    await goToMachine(user)
    await user.click(screen.getByRole('tab', { name: 'Perfiles' }))
    await user.click(screen.getByRole('button', { name: /Sincronizar con la cafetera/ }))

    const go = await screen.findByRole('button', { name: /borra 1 de la cafetera/ })
    await user.click(go)
    expect(posts).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: /Tocá de nuevo: borra 1 de la cafetera/ }))
    await waitFor(() => expect(posts).toEqual([{ actions: { 'machine:m1': 'delete-remote' } }]))
  })
})
