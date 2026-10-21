// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Mocks a nivel módulo: en node no hay plataforma nativa ni plugins reales.
const isNative = vi.fn(() => false)
const writeFile = vi.fn(async () => ({ uri: 'file:///cache/cafriend.json' }))
const share = vi.fn(async () => undefined)

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => isNative() } }))
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: { writeFile: (...a: unknown[]) => writeFile(...(a as [])) },
  Directory: { Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
}))
vi.mock('@capacitor/share', () => ({ Share: { share: (...a: unknown[]) => share(...(a as [])) } }))

const { exportBackup, parseBackup, mergeStores, serialize } = await import('./backup')
const { emptyStore } = await import('../store/persist')

beforeEach(() => {
  isNative.mockReturnValue(false)
  writeFile.mockClear()
  share.mockClear()
})

describe('exportBackup', () => {
  it('en el APK escribe el archivo y abre el diálogo del sistema', async () => {
    // Es el punto del cambio: en el WebView `<a download>` no hace nada
    // visible, así que el usuario no sabía dónde había quedado el backup.
    isNative.mockReturnValue(true)
    expect(await exportBackup(emptyStore())).toBe('shared')
    expect(writeFile).toHaveBeenCalledOnce()
    expect(share).toHaveBeenCalledOnce()

    const [[args]] = share.mock.calls as unknown as [[{ files: string[] }]]
    expect(args.files).toEqual(['file:///cache/cafriend.json'])
  })

  it('cancelar el diálogo no es un error', async () => {
    isNative.mockReturnValue(true)
    share.mockRejectedValueOnce(new Error('Share canceled'))
    expect(await exportBackup(emptyStore())).toBe('cancelled')
  })

  it('en el navegador descarga un archivo y no toca los plugins', async () => {
    // jsdom no implementa createObjectURL ni la descarga real: se observa el
    // <a download> que se crea, que es lo que dispara al navegador.
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    const clicks: HTMLAnchorElement[] = []
    const realClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      clicks.push(this as HTMLAnchorElement)
    }

    try {
      expect(await exportBackup(emptyStore())).toBe('downloaded')
      expect(writeFile).not.toHaveBeenCalled()
      expect(share).not.toHaveBeenCalled()
      expect(clicks).toHaveLength(1)
      expect(clicks[0].download).toMatch(/^cafriend-\d{4}-\d{2}-\d{2}\.json$/)
    } finally {
      HTMLAnchorElement.prototype.click = realClick
    }
  })
})

describe('parseBackup', () => {
  it('acepta el JSON que produce el propio export', () => {
    const parsed = parseBackup(serialize(emptyStore()))
    expect(parsed.recipes).toBe(3)
    expect(parsed.coffees).toBe(0)
  })

  it('rechaza texto que no es JSON', () => {
    expect(() => parseBackup('pegué cualquier cosa')).toThrow(/no es un JSON válido/i)
  })

  it('rechaza un JSON que no es un backup', () => {
    expect(() => parseBackup('{"hola":1}')).toThrow(/no parece un backup/i)
  })

  it('tolera espacios alrededor, como al pegar desde un mensaje', () => {
    expect(() => parseBackup(`\n\n  ${serialize(emptyStore())}  \n`)).not.toThrow()
  })
})

describe('mergeStores', () => {
  it('conserva lo propio y suma lo del archivo', () => {
    const now = new Date().toISOString()
    const mine = { ...emptyStore(), brews: [{ id: 'a', at: now, recipeName: 'x', dose: 1, totalWater: 1, ratio: 15 }] }
    const theirs = { ...emptyStore(), brews: [{ id: 'b', at: now, recipeName: 'y', dose: 1, totalWater: 1, ratio: 16 }] }
    expect(mergeStores(mine, theirs).brews.map((b) => b.id).sort()).toEqual(['a', 'b'])
  })
})
