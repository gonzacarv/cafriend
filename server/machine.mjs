// ─────────────────────────────────────────────────────────────────────────────
// Cliente de la GaggiMate: HTTP para el historial y WebSocket para los perfiles,
// el mismo protocolo que usa su propia web UI.
//
//   GET  http://<host>/api/status                 {"mode","tt","ct"}: sirve de ping
//   GET  http://<host>/api/history/index.bin      índice de shots
//   GET  http://<host>/api/history/NNNNNN.slog    un shot
//   WS   ws://<host>/ws                           {"tp":"req:…","rid":…} → {"tp":"res:…","rid":…}
//
// Es un ESP32: todo pasa por un único candado para no abrirle dos conexiones a
// la vez (el poller de shots y un sync de perfiles podrían coincidir).
// ─────────────────────────────────────────────────────────────────────────────
import { randomUUID } from 'node:crypto'

export class MachineError extends Error {}

/** Lo que se le muestra al usuario cuando la máquina no contesta. */
function why(err) {
  if (err instanceof MachineError) return err.message
  const code = err?.cause?.code ?? err?.code
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'no responde (¿está apagada?)'
  if (code === 'ECONNREFUSED') return 'rechazó la conexión'
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return 'no hay ruta hasta la máquina'
  return err?.message || 'error desconocido'
}

export function createMachine(host, { log = () => {} } = {}) {
  let chain = Promise.resolve()

  /** Serializa todo acceso a la máquina. */
  function exclusive(fn) {
    const run = chain.then(fn, fn)
    chain = run.catch(() => {})
    return run
  }

  async function http(path, { timeoutMs = 8000, binary = false } = {}) {
    if (!host) throw new MachineError('GAGGIMATE_HOST no está configurado')
    let res
    try {
      res = await fetch(`http://${host}${path}`, { signal: AbortSignal.timeout(timeoutMs) })
    } catch (err) {
      throw new MachineError(why(err))
    }
    if (!res.ok) throw new MachineError(`la máquina respondió ${res.status} a ${path}`)
    return binary ? Buffer.from(await res.arrayBuffer()) : res.json()
  }

  /**
   * Abre el WebSocket, corre `fn(request)` y lo cierra. Por el mismo socket
   * llegan `evt:status` cada pocos cientos de ms: se descarta todo lo que no
   * traiga el `rid` de un pedido pendiente.
   */
  async function withSocket(fn, { timeoutMs = 8000 } = {}) {
    if (!host) throw new MachineError('GAGGIMATE_HOST no está configurado')
    const ws = new WebSocket(`ws://${host}/ws`)
    const pending = new Map()

    await new Promise((ok, fail) => {
      const timer = setTimeout(() => {
        fail(new MachineError('no responde (¿está apagada?)'))
        try {
          ws.close()
        } catch {
          /* ya estaba cerrado */
        }
      }, 3000)
      ws.onopen = () => {
        clearTimeout(timer)
        ok()
      }
      ws.onerror = () => {
        clearTimeout(timer)
        fail(new MachineError('no se pudo abrir el WebSocket'))
      }
    })

    ws.onmessage = (event) => {
      if (typeof event.data !== 'string') return
      let msg
      try {
        msg = JSON.parse(event.data)
      } catch {
        return
      }
      const waiter = msg && pending.get(msg.rid)
      if (!waiter) return
      pending.delete(msg.rid)
      clearTimeout(waiter.timer)
      if (msg.error) waiter.fail(new MachineError(String(msg.error)))
      else waiter.ok(msg)
    }
    ws.onclose = () => {
      for (const waiter of pending.values()) {
        clearTimeout(waiter.timer)
        waiter.fail(new MachineError('la máquina cerró la conexión'))
      }
      pending.clear()
    }

    const request = (tp, fields = {}) =>
      new Promise((ok, fail) => {
        const rid = randomUUID()
        const timer = setTimeout(() => {
          pending.delete(rid)
          fail(new MachineError(`la máquina no respondió a ${tp}`))
        }, timeoutMs)
        pending.set(rid, { ok, fail, timer })
        ws.send(JSON.stringify({ ...fields, tp, rid }))
      })

    try {
      return await fn(request)
    } finally {
      try {
        ws.close()
      } catch {
        /* nada */
      }
    }
  }

  return {
    host,
    exclusive,
    status: () => http('/api/status', { timeoutMs: 2500 }),
    historyIndex: () => http('/api/history/index.bin', { binary: true }),
    shotLog: (id) => http(`/api/history/${String(id).padStart(6, '0')}.slog`, { binary: true, timeoutMs: 15000 }),
    withSocket,
    why,
    log,
  }
}

/** Los campos de estado de la UI del firmware, que no son parte del perfil. */
export function localForm(remote) {
  const { id: _id, favorite: _f, selected: _s, ...rest } = remote ?? {}
  return rest
}
