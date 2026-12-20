import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error módulo JS del server, sin tipos
import { parseShot, summarize } from '../../server/shotlog.mjs'
import type { Coffee, GmProfile } from '../store/schema'
import { diagnose, grindAt, suggestCoffee } from './dialin'
import type { Shot } from './gaggimate'

const turbo: GmProfile = {
  label: 'Turbo',
  type: 'pro',
  description: 'Claros - Gruesa - 15-20 s - 1:2.5 · presión pico 4-6 bar',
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

const shot = (n: string): Shot => ({
  uid: n,
  id: Number(n),
  rating: 0,
  machineNotes: null,
  profileHash: null,
  ...summarize(parseShot(readFileSync(join(__dirname, '../../server/fixtures', `${n}.slog`)))),
})

describe('diagnose', () => {
  it('#124: presión pegada al límite y fuera de ventana → más grueso', () => {
    const d = diagnose(shot('000124'), turbo)
    expect(d.direction).toBe('coarser')
    expect(d.step).toBe('1 o 2 puntos')
    expect(d.reasons[0]).toMatch(/pegada al límite de 6 bar/)
    expect(d.reasons.join(' ')).toMatch(/23,8 s/)
  })

  it('#121: dentro de la ventana y sin tocar el límite → en punto', () => {
    const d = diagnose(shot('000121'), turbo)
    expect(d.direction).toBe('ok')
    expect(d.step).toBeNull()
  })

  it('el sabor manda sobre los números', () => {
    const sour = diagnose(shot('000124'), turbo, { id: 'x', taste: 'sour', updatedAt: '' })
    expect(sour.direction).toBe('finer')
    expect(sour.reasons[0]).toMatch(/el sabor manda/)
    const balanced = diagnose(shot('000124'), turbo, { id: 'x', taste: 'balanced', updatedAt: '' })
    expect(balanced.direction).toBe('ok')
  })

  it('sin perfil no inventa', () => {
    expect(diagnose(shot('000124'), null).direction).toBe('unknown')
  })

  it('un shot cortado a mano antes del peso no se diagnostica', () => {
    const s = shot('000121')
    const d = diagnose({ ...s, weight: 19.6, dripTime: 3.5 }, turbo)
    expect(d.headline).toBe('Cortado antes del peso')
    expect(d.direction).toBe('unknown')
  })

  it('un flush no es un shot', () => {
    expect(diagnose({ ...shot('000121'), weight: 1.7 }, turbo).headline).toBe('No parece un shot')
  })
})

const coffee = (id: string, history: [string, number][]): Coffee => ({
  id,
  brand: id,
  type: '',
  countryCode: '',
  roastDate: '',
  status: 'active',
  createdAt: '',
  updatedAt: '',
  grind: {
    espresso: { current: history[0][1], history: history.map(([at, value], i) => ({ id: `${id}${i}`, at, value })) },
  },
})

describe('suggestCoffee / grindAt', () => {
  // El caso real del 19/12: shot a las 17:17, y un minuto después se abrió de 35 a 37.
  const motofeca = coffee('motofeca', [
    ['2026-12-19T20:18:15.000Z', 37],
    ['2026-11-09T21:49:00.000Z', 35],
  ])
  const otro = coffee('otro', [['2026-12-19T12:00:00.000Z', 40]])

  it('elige el café ajustado más cerca y la molienda vigente ANTES del shot', () => {
    const s = suggestCoffee([otro, motofeca], '2026-12-19T20:17:35.000Z')
    expect(s?.coffee.id).toBe('motofeca')
    expect(s?.grind).toBe(35)
  })

  it('no sugiere nada si no hubo ajustes cerca', () => {
    expect(suggestCoffee([motofeca], '2026-12-25T12:00:00.000Z')).toBeNull()
    expect(suggestCoffee([motofeca], null)).toBeNull()
  })

  it('grindAt sin historial previo es undefined', () => {
    expect(grindAt(motofeca, '2026-01-01T00:00:00.000Z')).toBeUndefined()
  })
})
