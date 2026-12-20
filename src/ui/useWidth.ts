import { useEffect, useRef, useState } from 'react'

/**
 * Ancho real de un elemento, en px. Los gráficos lo usan como ancho del
 * viewBox: así el texto de los ejes mide lo mismo en el teléfono que en la PC,
 * en vez de achicarse junto con todo el SVG.
 */
export function useWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(fallback)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width)
      if (w > 0) setWidth(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}
