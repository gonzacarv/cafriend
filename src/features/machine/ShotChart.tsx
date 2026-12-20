import { useMemo, useState, type PointerEvent } from 'react'
import type { ShotDetail } from '../../lib/gaggimate'
import { useWidth } from '../../ui/useWidth'
import { dec } from './shared'

const L = 28
const R = 30
const T = 14
const B = 22

/**
 * El shot como lo vivió la máquina. Presión a la izquierda (bar), flujo a la
 * derecha (ml/s) y el peso en su propia escala, porque en gramos no comparte
 * rango con ninguna de las otras dos.
 */
export function ShotChart({ detail }: { detail: ShotDetail }) {
  const { series: s, phases } = detail
  const [hover, setHover] = useState<number | null>(null)
  const [box, W] = useWidth<HTMLDivElement>(640)
  // Más bajo en el teléfono, pero no tanto que las curvas se aplasten.
  const H = Math.round(Math.min(260, Math.max(190, W * 0.45)))
  const PW = W - L - R
  const PH = H - T - B

  const geo = useMemo(() => {
    const total = Math.max(1, s.t.at(-1) ?? 1)
    const maxP = Math.max(10, Math.ceil(Math.max(...s.cp, ...s.tp)))
    const maxF = Math.max(6, Math.ceil(Math.max(...s.fl, ...s.tf, ...s.vf)))
    const maxW = Math.max(10, Math.max(...s.v) * 1.12)
    const x = (t: number) => L + (t / total) * PW
    const y = (v: number, max: number) => T + PH - (Math.max(0, Math.min(max, v)) / max) * PH
    const path = (ys: number[], max: number, keep: (i: number) => boolean = () => true) => {
      let d = ''
      let pen = false
      ys.forEach((v, i) => {
        if (!keep(i)) {
          pen = false
          return
        }
        d += `${pen ? 'L' : 'M'}${x(s.t[i]).toFixed(1)} ${y(v, max).toFixed(1)}`
        pen = true
      })
      return d
    }
    const step = PW < 400 ? (total <= 30 ? 10 : 15) : total <= 45 ? 5 : 10
    const ticks: number[] = []
    for (let t = 0; t <= total + 0.01; t += step) ticks.push(t)
    return { total, maxP, maxF, maxW, x, y, path, ticks }
  }, [s, PW, PH])

  const { maxP, maxF, maxW, x, y, path, ticks, total } = geo
  const bounds = phases.map((p) => ({ name: p.name, t: s.t[Math.min(p.sample, s.t.length - 1)] ?? 0 }))

  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const t = ((e.clientX - box.left) / box.width) * total
    let best = 0
    for (let i = 0; i < s.t.length; i++) if (Math.abs(s.t[i] - t) < Math.abs(s.t[best] - t)) best = i
    setHover(best)
  }

  const i = hover
  return (
    <div className="chart" ref={box}>
      <div className="chart__readout tnum" aria-live="polite">
        {i === null ? (
          <span className="subtitle">Tocá o pasá el mouse por el gráfico para ver cada instante.</span>
        ) : (
          <>
            <b>{dec(s.t[i])} s</b>
            <span className="chart__key chart__key--p">{dec(s.cp[i])} bar</span>
            <span className="chart__key chart__key--f">{dec(s.fl[i])} ml/s</span>
            <span className="chart__key chart__key--w">{dec(s.v[i])} g</span>
            <span className="subtitle">{dec(s.ct[i])} °C</span>
          </>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart__svg" role="img" aria-label="Presión, flujo y peso del shot">
        {[0, 0.25, 0.5, 0.75, 1].map((k) => (
          <g key={k}>
            <line className="chart__grid" x1={L} x2={W - R} y1={T + PH * (1 - k)} y2={T + PH * (1 - k)} />
            <text className="chart__axis" x={L - 6} y={T + PH * (1 - k) + 4} textAnchor="end">
              {dec(maxP * k, 0)}
            </text>
            <text className="chart__axis" x={W - R + 6} y={T + PH * (1 - k) + 4}>
              {dec(maxF * k, 0)}
            </text>
          </g>
        ))}
        {ticks.map((t) => (
          <text key={t} className="chart__axis" x={x(t)} y={H - 6} textAnchor="middle">
            {t}s
          </text>
        ))}
        {bounds.map((b, k) => (
          <g key={k}>
            <line className="chart__phase" x1={x(b.t)} x2={x(b.t)} y1={T} y2={T + PH} />
            <text className="chart__phase-label" x={x(b.t) + 4} y={T - 3}>
              {b.name}
            </text>
          </g>
        ))}

        <path className="chart__line chart__line--w" d={path(s.v, maxW)} />
        <path className="chart__line chart__line--tp" d={path(s.tp, maxP, (k) => s.tp[k] > 0)} />
        <path className="chart__line chart__line--tf" d={path(s.tf, maxF, (k) => s.tf[k] > 0)} />
        <path className="chart__line chart__line--vf" d={path(s.vf, maxF)} />
        <path className="chart__line chart__line--f" d={path(s.fl, maxF)} />
        <path className="chart__line chart__line--p" d={path(s.cp, maxP)} />

        {i !== null && (
          <g>
            <line className="chart__cursor" x1={x(s.t[i])} x2={x(s.t[i])} y1={T} y2={T + PH} />
            <circle className="chart__dot chart__dot--p" cx={x(s.t[i])} cy={y(s.cp[i], maxP)} r={4} />
            <circle className="chart__dot chart__dot--f" cx={x(s.t[i])} cy={y(s.fl[i], maxF)} r={4} />
            <circle className="chart__dot chart__dot--w" cx={x(s.t[i])} cy={y(s.v[i], maxW)} r={4} />
          </g>
        )}
        <rect
          x={L}
          y={T}
          width={PW}
          height={PH}
          fill="transparent"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
          style={{ touchAction: 'pan-y' }}
        />
      </svg>
      <div className="chart__legend">
        <span className="chart__key chart__key--p">Presión (bar)</span>
        <span className="chart__key chart__key--f">Flujo de bomba (ml/s)</span>
        <span className="chart__key chart__key--vf">En taza (g/s)</span>
        <span className="chart__key chart__key--w">Peso (g)</span>
        <span className="chart__key chart__key--target">Objetivo</span>
      </div>
    </div>
  )
}
