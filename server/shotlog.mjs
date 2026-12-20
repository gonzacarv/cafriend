// ─────────────────────────────────────────────────────────────────────────────
// Lectura del historial de shots de la GaggiMate.
//
// Dos formatos binarios, los dos little-endian, definidos en el firmware en
// src/display/models/shot_log_format.h (jniebuhr/gaggimate):
//
//   index.bin   cabecera de 32 bytes ('SIDX') + una entrada de 128 por shot
//   NNNNNN.slog cabecera de 512 bytes ('SHOT') + una muestra cada 250 ms
//
// La muestra cambió de tamaño entre versiones (26 bytes en v5, 28 en v6, 30 en
// v7+). Lo que no cambió es el orden de los campos ni la cabecera hasta el
// byte 512, así que un solo lector cubre todas.
//
// Este módulo es puro: recibe bytes y devuelve objetos. No toca disco ni red,
// para poder testearlo con shots reales de fixture.
// ─────────────────────────────────────────────────────────────────────────────

const INDEX_MAGIC = 0x58444953 // 'SIDX'
const SHOT_MAGIC = 0x544f4853 // 'SHOT'
const HEADER_SIZE = 512

export const SHOT_FLAG_COMPLETED = 0x01
export const SHOT_FLAG_DELETED = 0x02
export const SHOT_FLAG_HAS_NOTES = 0x04

/** Bit de `si`: el shot terminó y lo que sigue es el goteo final. */
const SI_EXTENDED_RECORDING = 0x10

/** Motivo por el que terminó una fase (PHASE_EXIT_REASON_* del firmware). */
const EXIT_REASONS = {
  1: 'weight',
  2: 'pressure',
  3: 'flow',
  4: 'pumped',
  5: 'time',
  6: 'safety',
  7: 'manual',
  8: 'released',
  9: 'ratio',
}

/** Debajo de esto el epoch no es una fecha: la máquina arrancó sin hora (NTP). */
const MIN_EPOCH = 1_000_000_000

function cstr(buf, start, len) {
  const slice = buf.subarray(start, start + len)
  const end = slice.indexOf(0)
  return slice.subarray(0, end === -1 ? slice.length : end).toString('utf8')
}

// ── index.bin ────────────────────────────────────────────────────────────────

/**
 * @param {Buffer} buf
 * @returns {{ nextId: number, entries: Array<{id:number, epoch:number, durationMs:number, weight:number, rating:number, flags:number, profileId:string, profileName:string}> }}
 */
export function parseIndex(buf) {
  if (buf.length < 32 || buf.readUInt32LE(0) !== INDEX_MAGIC) throw new Error('index.bin inválido')
  const entrySize = buf.readUInt16LE(6) || 128
  const count = buf.readUInt32LE(8)
  const nextId = buf.readUInt32LE(12)
  const entries = []
  for (let i = 0; i < count; i++) {
    const o = 32 + i * entrySize
    if (o + entrySize > buf.length) break
    entries.push({
      id: buf.readUInt32LE(o),
      epoch: buf.readUInt32LE(o + 4),
      durationMs: buf.readUInt32LE(o + 8),
      weight: buf.readUInt16LE(o + 12) / 10,
      rating: buf.readUInt8(o + 14),
      flags: buf.readUInt8(o + 15),
      profileId: cstr(buf, o + 16, 32),
      profileName: cstr(buf, o + 48, 48),
    })
  }
  return { nextId, entries }
}

// ── .slog ────────────────────────────────────────────────────────────────────

/** Tamaño de muestra, con la misma lógica que shotLogSampleSize() del firmware. */
function sampleSize(version, reserved0, fieldsMask) {
  const elapsed = version >= 6 && !(version === 6 && reserved0 === 26 && fieldsMask === 0x1fff)
  const expected = version >= 7 ? 30 : elapsed ? 28 : 26
  return reserved0 === 0 || reserved0 === expected ? { size: expected, elapsed } : null
}

/**
 * Series en columnas. Unidades ya convertidas: s, °C, bar, ml/s, g.
 * @typedef {{ t:number[], tt:number[], ct:number[], tp:number[], cp:number[], fl:number[], tf:number[], pf:number[], vf:number[], v:number[], ev:number[], pr:number[], si:number[] }} Series
 */

/**
 * @param {Buffer} buf
 */
export function parseShot(buf) {
  if (buf.length < HEADER_SIZE || buf.readUInt32LE(0) !== SHOT_MAGIC) throw new Error('.slog inválido')
  const version = buf.readUInt8(4)
  const reserved0 = buf.readUInt8(5)
  const headerSize = buf.readUInt16LE(6) || HEADER_SIZE
  const intervalMs = buf.readUInt16LE(8) || 250
  const fieldsMask = buf.readUInt32LE(12)
  const declared = buf.readUInt32LE(16)
  const durationMs = buf.readUInt32LE(20)
  const epoch = buf.readUInt32LE(24)
  const profileId = cstr(buf, 28, 32)
  const profileName = cstr(buf, 60, 48)
  const finalWeight = buf.readUInt16LE(108) / 10

  const transitions = []
  const declaredPhases = buf.readUInt8(458)
  for (let k = 0; k < 12; k++) {
    const o = 110 + k * 29
    const name = cstr(buf, o + 4, 25)
    if (!name && k >= declaredPhases) break
    transitions.push({
      sample: buf.readUInt16LE(o),
      number: buf.readUInt8(o + 2),
      reason: EXIT_REASONS[buf.readUInt8(o + 3)] ?? null,
      name,
    })
  }
  const finalReason = EXIT_REASONS[buf.readUInt8(459)] ?? null

  const layout = sampleSize(version, reserved0, fieldsMask)
  if (!layout) throw new Error(`.slog con muestras de tamaño desconocido (v${version}, ${reserved0} B)`)
  const available = Math.floor((buf.length - headerSize) / layout.size)
  // El sampleCount se escribe al final del shot: un archivo cortado a la mitad
  // (shot en curso, descarga interrumpida) declara menos o 0. Mandan los bytes.
  const count = declared > 0 ? Math.min(declared, available) : available

  /** @type {Series} */
  const s = { t: [], tt: [], ct: [], tp: [], cp: [], fl: [], tf: [], pf: [], vf: [], v: [], ev: [], pr: [], si: [] }
  for (let i = 0; i < count; i++) {
    let o = headerSize + i * layout.size
    let t
    if (layout.elapsed) {
      t = buf.readUInt32LE(o) / 1000
      o += 4
    } else {
      // v5: el primer campo es el número de muestra, no milisegundos.
      t = (buf.readUInt16LE(o) * intervalMs) / 1000
      o += 2
    }
    s.t.push(t)
    s.tt.push(buf.readUInt16LE(o) / 10)
    s.ct.push(buf.readUInt16LE(o + 2) / 10)
    s.tp.push(buf.readUInt16LE(o + 4) / 10)
    s.cp.push(buf.readUInt16LE(o + 6) / 10)
    s.fl.push(buf.readInt16LE(o + 8) / 100)
    s.tf.push(buf.readInt16LE(o + 10) / 100)
    s.pf.push(buf.readInt16LE(o + 12) / 100)
    s.vf.push(buf.readInt16LE(o + 14) / 100)
    s.v.push(buf.readUInt16LE(o + 16) / 10)
    s.ev.push(buf.readUInt16LE(o + 18) / 10)
    s.pr.push(buf.readUInt16LE(o + 20) / 100)
    s.si.push(buf.readUInt16LE(o + 22))
  }

  return {
    version,
    epoch,
    at: epoch >= MIN_EPOCH ? new Date(epoch * 1000).toISOString() : null,
    durationMs,
    profileId,
    profileName,
    finalWeight,
    transitions,
    finalReason,
    series: s,
  }
}

// ── resumen ──────────────────────────────────────────────────────────────────

const round = (x, d = 1) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null)
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
function median(xs) {
  if (!xs.length) return NaN
  const sorted = [...xs].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** Peso desde el que se cuenta "primera gota": menos es ruido de la balanza. */
const DRIP_G = 1
/** Margen para decir que la presión o el flujo llegaron a su objetivo. */
const NEAR_BAR = 0.3
const NEAR_FLOW = 0.3

/**
 * Hechos del shot, sin interpretar. Qué significan (si la molienda está fina o
 * gruesa) depende del perfil y del sabor, y eso lo decide el cliente.
 *
 * Las métricas por fase dicen, para cada tramo, si la presión llegó a su
 * objetivo/límite y si el flujo llegó al suyo. Con eso y el modo de la bomba
 * de esa fase (que está en el perfil, no en el log) se sabe cuál de los dos
 * mandaba: en una fase por flujo, presión pegada al límite y flujo corto
 * significa una pastilla que frena más de lo que el perfil esperaba.
 *
 * @param {ReturnType<typeof parseShot>} shot
 */
export function summarize(shot) {
  const s = shot.series
  const n = s.t.length
  const tAt = (i) => (i >= 0 && i < n ? s.t[i] : null)

  // Fin del bombeo: lo que viene después es el goteo que se registra para
  // pesar el final. Sin ese bit (firmware viejo), el último objetivo de
  // presión distinto de cero.
  let end = s.si.findIndex((x) => x & SI_EXTENDED_RECORDING)
  if (end === -1) {
    end = n
    for (let i = n - 1; i >= 0; i--) {
      if (s.tp[i] > 0 || s.tf[i] > 0) {
        end = i + 1
        break
      }
    }
  }
  const brewEnd = tAt(Math.min(end, n - 1)) ?? 0

  const hasScale = s.v.some((x) => x > 0)
  const weights = hasScale ? s.v : s.ev
  const dripIdx = weights.findIndex((x) => x >= DRIP_G)
  const firstDrip = dripIdx === -1 ? null : tAt(dripIdx)

  const bounds = shot.transitions.map((tr, k) => ({
    ...tr,
    from: tr.sample,
    to: Math.min(k + 1 < shot.transitions.length ? shot.transitions[k + 1].sample : end, end),
  }))

  const phases = bounds.map((b) => {
    const idx = []
    for (let i = b.from; i < b.to && i < n; i++) idx.push(i)
    // El primer segundo de cada fase es la rampa desde la anterior: no dice
    // nada de la pastilla y ensucia los promedios de fases cortas.
    const settled = idx.filter((i) => s.t[i] - s.t[b.from] >= 1)
    const use = settled.length >= 4 ? settled : idx
    const share = (pred) => (use.length ? use.filter(pred).length / use.length : 0)
    return {
      number: b.number,
      name: b.name,
      start: round(tAt(b.from) ?? 0, 2),
      end: round(tAt(Math.min(b.to, n - 1)) ?? 0, 2),
      exit: b.reason,
      pressure: round(median(use.map((i) => s.cp[i]))),
      pressureMax: round(Math.max(...use.map((i) => s.cp[i]))),
      pressureTarget: round(median(use.map((i) => s.tp[i]))),
      flow: round(mean(use.map((i) => s.fl[i])), 2),
      flowTarget: round(median(use.map((i) => s.tf[i])), 2),
      cupFlow: round(mean(use.map((i) => Math.max(0, s.vf[i]))), 2),
      atPressure: round(share((i) => s.tp[i] > 0 && s.cp[i] >= s.tp[i] - NEAR_BAR), 2),
      atFlow: round(share((i) => s.tf[i] > 0 && s.fl[i] >= s.tf[i] - NEAR_FLOW), 2),
    }
  })

  const pumping = []
  for (let i = 0; i < end && i < n; i++) pumping.push(i)

  // El corte final: el de la última fase, que es la que estaba corriendo.
  const lastExit = shot.finalReason ?? bounds.at(-1)?.reason ?? null

  return {
    at: shot.at,
    epoch: shot.epoch,
    profileId: shot.profileId,
    profileName: shot.profileName,
    version: shot.version,
    /** Lo que registró la máquina, goteo final incluido. */
    duration: round(shot.durationMs / 1000),
    /** Desde que arranca la bomba hasta que corta. */
    brewTime: round(brewEnd),
    weight: round(shot.finalWeight || Math.max(0, ...weights)),
    hasScale,
    firstDrip: round(firstDrip),
    /** Desde la primera gota hasta el corte: el reloj de la ventana de tiempo del perfil. */
    dripTime: firstDrip === null ? null : round(brewEnd - firstDrip),
    exit: lastExit,
    pressureMax: round(Math.max(0, ...pumping.map((i) => s.cp[i]))),
    startPressure: round(s.cp[0] ?? 0),
    startTemp: round(s.ct[0] ?? 0),
    targetTemp: round(s.tt[0] ?? 0),
    phases,
  }
}

/** Para el gráfico: las series hasta el final del goteo, redondeadas. */
export function seriesForChart(shot) {
  const s = shot.series
  const pick = (xs, d) => xs.map((x) => round(x, d))
  return {
    t: pick(s.t, 2),
    cp: pick(s.cp, 2),
    tp: pick(s.tp, 1),
    fl: pick(s.fl, 2),
    tf: pick(s.tf, 2),
    vf: pick(s.vf.map((x) => Math.max(0, x)), 2),
    v: pick(s.v.some((x) => x > 0) ? s.v : s.ev, 1),
    ct: pick(s.ct, 1),
  }
}
