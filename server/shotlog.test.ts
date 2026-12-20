import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error módulo JS del server, sin tipos
import { parseIndex, parseShot, seriesForChart, summarize } from './shotlog.mjs'

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name))

describe('parseIndex', () => {
  it('lee las 125 entradas del índice real', () => {
    const { nextId, entries } = parseIndex(fixture('index.bin'))
    expect(nextId).toBe(125)
    expect(entries).toHaveLength(125)
    expect(entries.at(-1)).toEqual({
      id: 124,
      epoch: 1797711455,
      durationMs: 34375,
      weight: 45.2,
      rating: 0,
      flags: 1,
      profileId: 'ywLpm5f01u',
      profileName: 'Turbo',
    })
  })

  it('rechaza algo que no es un índice', () => {
    expect(() => parseIndex(Buffer.from('hola mundo, esto no es un SIDX válido'))).toThrow()
  })
})

describe('parseShot (v5, muestras de 26 bytes)', () => {
  const shot = parseShot(fixture('000124.slog'))

  it('lee la cabecera', () => {
    expect(shot.version).toBe(5)
    expect(shot.profileName).toBe('Turbo')
    expect(shot.finalWeight).toBe(45.2)
    expect(shot.at).toBe('2026-12-19T20:17:35.000Z')
    expect(shot.transitions.map((t: { name: string; sample: number }) => [t.name, t.sample])).toEqual([
      ['Fill', 0],
      ['Extraction', 20],
    ])
  })

  it('convierte las unidades de las muestras', () => {
    const s = shot.series
    expect(s.t[4]).toBe(1) // muestra 4 × 250 ms
    expect(s.tp[40]).toBe(6) // límite de 6 bar de la fase Extraction
    expect(s.cp[40]).toBe(6)
    expect(s.tf[40]).toBe(4) // objetivo de 4 ml/s
    expect(s.fl[40]).toBeCloseTo(1.81)
  })

  it('las series del gráfico tienen todas el mismo largo', () => {
    const c = seriesForChart(shot)
    const lengths = Object.values(c).map((xs) => (xs as number[]).length)
    expect(new Set(lengths).size).toBe(1)
    expect(Math.min(...c.vf)).toBeGreaterThanOrEqual(0)
  })
})

describe('summarize', () => {
  it('#124: Turbo lento, con la presión pegada al límite', () => {
    const s = summarize(parseShot(fixture('000124.slog')))
    expect(s.duration).toBe(34.4)
    expect(s.brewTime).toBe(30.3)
    expect(s.weight).toBe(45.2)
    expect(s.firstDrip).toBe(6.5)
    expect(s.dripTime).toBe(23.8)
    const extraction = s.phases[1]
    expect(extraction.name).toBe('Extraction')
    expect(extraction.pressure).toBe(6)
    expect(extraction.atPressure).toBeGreaterThan(0.9)
    expect(extraction.atFlow).toBe(0)
    expect(extraction.flow).toBeLessThan(3)
  })

  it('#121: Turbo como pide el perfil', () => {
    const s = summarize(parseShot(fixture('000121.slog')))
    expect(s.dripTime).toBe(15)
    const extraction = s.phases[1]
    expect(extraction.pressureMax).toBeLessThan(5)
    expect(extraction.atPressure).toBe(0)
    expect(extraction.atFlow).toBeGreaterThan(0.7)
  })

  it('#98: extracción larga, 26 s desde la primera gota', () => {
    const s = summarize(parseShot(fixture('000098.slog')))
    expect(s.dripTime).toBe(26)
    expect(s.phases[1].atPressure).toBeGreaterThan(0.9)
  })
})
