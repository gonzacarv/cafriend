import { useMemo, useState, type PointerEvent } from 'react'
import { buildCurve, pumpDesc } from '../../lib/gmprofile'
import type { GmProfile } from '../../store/schema'
import { useWidth } from '../../ui/useWidth'
import { dec } from './shared'

const MAX_P = 12
const MAX_F = 10

/**
 * Curva OBJETIVO del perfil: lo que la bomba intenta, no lo que va a pasar.
 * La presión real depende de la pastilla; el tope de cada fase es su
 * duración, aunque corte antes por peso o presión.
 */
export function ProfileChart({
  profile,
  highlight,
  compact = false,
}: {
  profile: GmProfile
  highlight?: number
  compact?: boolean
}) {
  const [box, measured] = useWidth<HTMLDivElement>(640)
  const W = compact ? 300 : measured
  const H = compact ? 70 : Math.round(Math.min(230, Math.max(170, W * 0.4)))
  const L = compact ? 2 : 28
  const R = compact ? 2 : 30
  const T = compact ? 4 : 14
  const B = compact ? 4 : 22
  const PW = W - L - R
  const PH = H - T - B

  const curve = useMemo(() => buildCurve(profile, compact ? 0.5 : 0.1), [profile, compact])
  const [hover, setHover] = useState<number | null>(null)
  const x = (t: number) => L + (t / curve.total) * PW
  const yP = (v: number) => T + PH - (Math.max(0, Math.min(MAX_P, v)) / MAX_P) * PH
  const yF = (v: number) => T + PH - (Math.max(0, Math.min(MAX_F, v)) / MAX_F) * PH
  const line = (sel: (p: (typeof curve.pts)[number]) => number, y: (v: number) => number) =>
    curve.pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(sel(p)).toFixed(1)}`).join('')

  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const t = ((e.clientX - box.left) / box.width) * curve.total
    let best = 0
    for (let i = 0; i < curve.pts.length; i++) if (Math.abs(curve.pts[i].t - t) < Math.abs(curve.pts[best].t - t)) best = i
    setHover(best)
  }

  const step = PW < 400 ? (curve.total <= 60 ? 15 : 30) : curve.total <= 30 ? 5 : curve.total <= 90 ? 15 : 30
  const ticks: number[] = []
  if (!compact) for (let t = 0; t <= curve.total + 0.01; t += step) ticks.push(t)
  const hp = hover === null ? null : curve.pts[hover]
  const hphase = hp ? profile.phases[hp.phase] : null

  return (
    <div className={compact ? 'chart chart--compact' : 'chart'} ref={box}>
      {!compact && (
        <div className="chart__readout tnum">
          {hp && hphase ? (
            <>
              <b>{dec(hp.t)} s</b>
              <span>{hphase.name}</span>
              <span className="chart__key chart__key--p">{dec(hp.p)} bar</span>
              <span className="chart__key chart__key--f">{dec(hp.f)} ml/s</span>
              <span className="subtitle">{pumpDesc(hphase)}</span>
            </>
          ) : (
            <span className="subtitle">Curva objetivo: lo que pide el perfil, no lo que va a hacer la pastilla.</span>
          )}
        </div>
      )}
      <svg viewBox={`0 0 ${W} ${H}`} className="chart__svg" aria-hidden={compact} role="img" aria-label={`Curva de ${profile.label}`}>
        {highlight !== undefined && curve.bounds[highlight] && (
          <rect
            className="chart__band"
            x={x(curve.bounds[highlight].start)}
            y={T}
            width={x(curve.bounds[highlight].end) - x(curve.bounds[highlight].start)}
            height={PH}
          />
        )}
        {!compact &&
          [0, 0.25, 0.5, 0.75, 1].map((k) => (
            <g key={k}>
              <line className="chart__grid" x1={L} x2={W - R} y1={T + PH * (1 - k)} y2={T + PH * (1 - k)} />
              <text className="chart__axis" x={L - 6} y={T + PH * (1 - k) + 4} textAnchor="end">
                {MAX_P * k}
              </text>
              <text className="chart__axis" x={W - R + 6} y={T + PH * (1 - k) + 4}>
                {dec(MAX_F * k, 0)}
              </text>
            </g>
          ))}
        {ticks.map((t) => (
          <text key={t} className="chart__axis" x={x(t)} y={H - 6} textAnchor="middle">
            {Math.round(t)}s
          </text>
        ))}
        {curve.bounds.map((b, k) => (
          <g key={k}>
            {k > 0 && <line className="chart__phase" x1={x(b.start)} x2={x(b.start)} y1={T} y2={T + PH} />}
            {!compact && (
              <text className="chart__phase-label" x={x(b.start) + 4} y={T - 3}>
                {b.name}
              </text>
            )}
          </g>
        ))}
        <path className="chart__line chart__line--f chart__line--dash" d={line((p) => p.f, yF)} />
        <path className="chart__line chart__line--p" d={line((p) => p.p, yP)} />
        {hp && (
          <g>
            <line className="chart__cursor" x1={x(hp.t)} x2={x(hp.t)} y1={T} y2={T + PH} />
            <circle className="chart__dot chart__dot--p" cx={x(hp.t)} cy={yP(hp.p)} r={4} />
            <circle className="chart__dot chart__dot--f" cx={x(hp.t)} cy={yF(hp.f)} r={4} />
          </g>
        )}
        {!compact && (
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
        )}
      </svg>
    </div>
  )
}
