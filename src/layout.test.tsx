// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import App from './App'
import { StoreProvider } from './store/useStore'
import { newId, type Coffee, type Store } from './store/schema'
import { emptyStore } from './store/persist'

/**
 * jsdom no hace layout, así que no puede medir un desborde real. Lo que sí
 * puede verificarse son las reglas que lo causaban.
 *
 * Hubo dos bugs encadenados con el mismo síntoma (la tarjeta más ancha que la
 * pantalla y el número del molinillo cortado):
 *
 *   1. El nombre era un <span> inline y `text-overflow: ellipsis` no recorta
 *      elementos inline.
 *   2. La lista es un grid, y sus items tienen `min-width: auto`: se niegan a
 *      achicarse por debajo de su contenido salvo `minmax(0, 1fr)`.
 *
 * La solución final no recorta el nombre: lo deja pasar a dos renglones y
 * protege el número, que es el dato que se lee de un vistazo.
 */

const coffee = (brand: string, type: string): Coffee => {
  const t = new Date().toISOString()
  return {
    id: newId(),
    brand,
    type,
    countryCode: 'BR',
    roastDate: t.slice(0, 10),
    status: 'active',
    createdAt: t,
    updatedAt: t,
    grind: { espresso: { current: 40, history: [{ id: newId(), value: 40, at: t }] } },
  }
}

const seedWith = (coffees: Coffee[]) => {
  const store: Store = { ...emptyStore(), coffees }
  localStorage.setItem('cafriend.v2', JSON.stringify(store))
}

// jsdom no procesa el import de CSS: se inyecta la hoja real para que
// getComputedStyle mida lo que el teléfono va a aplicar de verdad.
beforeAll(() => {
  const style = document.createElement('style')
  // En jsdom, import.meta.url no es file://, así que se resuelve desde la raíz.
  style.textContent = readFileSync('src/styles.css', 'utf8')
  document.head.appendChild(style)
})

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('la app nunca desborda a lo ancho', () => {
  it('el nombre largo pasa a otro renglón en vez de estirar la tarjeta', () => {
    seedWith([coffee('Indios verdes', 'Gourmet pedra azul')])
    render(
      <StoreProvider>
        <App />
      </StoreProvider>,
    )

    const name = document.querySelector('.coffee__name') as HTMLElement
    expect(name).toBeTruthy()
    expect(getComputedStyle(name).display).toBe('block')
    // Nada de nowrap: con nowrap el mínimo de la tarjeta es el nombre entero.
    expect(getComputedStyle(name).whiteSpace).not.toBe('nowrap')
    expect(getComputedStyle(name).overflowWrap).toBe('anywhere')
  })

  it('la lista deja que sus tarjetas se achiquen', () => {
    seedWith([coffee('Indios verdes', 'Gourmet pedra azul')])
    render(
      <StoreProvider>
        <App />
      </StoreProvider>,
    )

    // Sin minmax(0, 1fr) el item del grid nunca baja de su min-content.
    const list = document.querySelector('.card-list') as HTMLElement
    expect(list).toBeTruthy()
    expect(getComputedStyle(list).gridTemplateColumns).toBe('minmax(0, 1fr)')
    expect(getComputedStyle(document.querySelector('.coffee') as HTMLElement).minWidth).toBe('0px')
  })

  it('el número del molinillo nunca se encoge', () => {
    seedWith([coffee('Indios verdes', 'Gourmet pedra azul')])
    render(
      <StoreProvider>
        <App />
      </StoreProvider>,
    )

    const setting = document.querySelector('.coffee__setting') as HTMLElement
    expect(getComputedStyle(setting).flexShrink).toBe('0')
  })

  it('el contenedor deja encoger al texto y el body no scrollea de costado', () => {
    seedWith([coffee('Motofeca', 'Underground')])
    render(
      <StoreProvider>
        <App />
      </StoreProvider>,
    )

    // min-width:0 es lo que permite que un flex item se achique por debajo de
    // su contenido; sin eso el ellipsis nunca se activa.
    expect(getComputedStyle(document.querySelector('.coffee__info') as HTMLElement).minWidth).toBe('0px')
    expect(getComputedStyle(document.querySelector('.coffee__main') as HTMLElement).minWidth).toBe('0px')
    expect(getComputedStyle(document.body).overflowX).toBe('hidden')
  })

  it('la tabla del plan scrollea dentro de su caja, no arrastra la pantalla', () => {
    render(
      <StoreProvider>
        <App />
      </StoreProvider>,
    )
    // El wrapper existe en el CSS aunque la tabla se monte al preparar; basta
    // con que la regla esté declarada.
    const style = [...document.styleSheets]
      .flatMap((s) => [...s.cssRules])
      .map((r) => r.cssText)
      .join('')
    expect(style).toContain('.plan-wrap')
  })
})
