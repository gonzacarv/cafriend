// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchForUpdates } from './pwa'

function fakeServiceWorker(controller: object | null) {
  const target = new EventTarget()
  const update = vi.fn(async () => undefined)
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: Object.assign(target, { controller, getRegistration: async () => ({ update }) }),
  })
  return { fire: () => target.dispatchEvent(new Event('controllerchange')), update }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('watchForUpdates', () => {
  it('recarga cuando un service worker nuevo reemplaza al que servía la página', () => {
    const sw = fakeServiceWorker({})
    const reload = vi.fn()
    watchForUpdates(reload)
    sw.fire()
    expect(reload).toHaveBeenCalledOnce()
  })

  it('la primera instalación no recarga: la página ya es la versión nueva', () => {
    const sw = fakeServiceWorker(null)
    const reload = vi.fn()
    watchForUpdates(reload)
    sw.fire()
    expect(reload).not.toHaveBeenCalled()
  })

  it('con un brew en curso espera a que termine', () => {
    const sw = fakeServiceWorker({})
    const reload = vi.fn()
    document.body.innerHTML = '<div class="brew"></div>'
    watchForUpdates(reload)
    sw.fire()
    vi.advanceTimersByTime(10_000)
    expect(reload).not.toHaveBeenCalled()

    document.body.innerHTML = ''
    vi.advanceTimersByTime(3_000)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('al volver a la app pregunta si hay versión nueva', async () => {
    const sw = fakeServiceWorker({})
    watchForUpdates(vi.fn())
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.runOnlyPendingTimersAsync()
    expect(sw.update).toHaveBeenCalled()
  })
})
