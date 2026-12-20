// ─────────────────────────────────────────────────────────────────────────────
// cafriend-sync — un único JSON compartido entre los dispositivos que corren
// CaFriend, más la propia app servida para la LAN.
//
// La API es deliberadamente tonta: guarda y devuelve el store completo. Toda
// la decisión de qué gana vive en el cliente (src/lib/sync.ts), que ya tiene
// el merge por `updatedAt` escrito y testeado. Acá solo hay un contador de
// revisión para que dos dispositivos no se pisen sin darse cuenta.
//
//   GET  /health   ok, sin auth
//   GET  /store    { rev, updatedAt, store }   rev 0 y store null si está vacío
//   PUT  /store    cuerpo = Store, header If-Match: <rev>  → 409 si no coincide
//   GET  /*        estáticos de /web, con fallback a index.html
//
// Y la GaggiMate (ver shots.mjs y profiles.mjs), que el navegador no puede
// alcanzar por su cuenta: la app se sirve por HTTPS y la máquina habla HTTP y
// ws:// en la LAN.
//
//   GET  /shots                      resúmenes de todos los shots copiados
//   GET  /shots/<uid>                un shot con sus series, para el gráfico
//   POST /shots/refresh              leer la máquina ahora
//   GET  /machine/profiles/plan      perfiles del store vs. la máquina (?cached=1 no la consulta)
//   POST /machine/profiles/apply     { actions: { key: acción } }
// ─────────────────────────────────────────────────────────────────────────────
import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { readFile, writeFile, rename, copyFile, readdir, unlink, stat, mkdir } from 'node:fs/promises'
import { join, normalize, extname, resolve } from 'node:path'
import { createMachine } from './machine.mjs'
import { createShots } from './shots.mjs'
import { createProfileSync } from './profiles.mjs'
import { keepRecords } from './records.mjs'

const PORT = Number(process.env.PORT ?? 8080)
const DATA = process.env.DATA_DIR ?? '/data'
const WEB = process.env.WEB_DIR ?? '/web'
const TOKEN = process.env.CAFRIEND_TOKEN ?? ''
const GAGGIMATE_HOST = process.env.GAGGIMATE_HOST ?? ''

const STORE_FILE = join(DATA, 'cafriend.json')
const REV_FILE = join(DATA, 'rev')
const HISTORY = join(DATA, 'history')
/** Cuántas versiones viejas se guardan. Un store típico pesa pocos KB. */
const HISTORY_KEEP = 20
/** Un store de 5 MB serían decenas de miles de registros: es un cuerpo hostil. */
const MAX_BODY = 5 * 1024 * 1024

const ALLOWED_ORIGINS = new Set([
  'https://localhost',           // WebView del APK (androidScheme: https)
  'https://gonzacarv.github.io', // la web publicada en GitHub Pages
  'http://localhost:5173',       // vite dev
])

if (!TOKEN) {
  console.error('cafriend-sync: falta CAFRIEND_TOKEN en el entorno')
  process.exit(1)
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

// ── estado ───────────────────────────────────────────────────────────────────

/**
 * El `rev` se mantiene en memoria y en disco. En disco para sobrevivir un
 * reinicio: si volviera a 0 después de cada restart, los clientes creerían
 * que nadie tocó nada y subirían su versión encima de la del otro.
 */
let rev = 0

async function loadRev() {
  try {
    const n = Number((await readFile(REV_FILE, 'utf8')).trim())
    rev = Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0
  } catch {
    rev = 0
  }
}

async function readStore() {
  try {
    const text = await readFile(STORE_FILE, 'utf8')
    return { text, updatedAt: (await stat(STORE_FILE)).mtime.toISOString() }
  } catch {
    return null
  }
}

/** Escribe por tmp + rename: un corte de luz a mitad no deja un JSON trunco. */
async function writeStore(text) {
  await archivePrevious()
  const tmp = `${STORE_FILE}.tmp`
  await writeFile(tmp, text, 'utf8')
  await rename(tmp, STORE_FILE)
  rev += 1
  await writeFile(REV_FILE, String(rev), 'utf8')
  return rev
}

/**
 * Serializa las escrituras del store. Antes había un solo escritor (el PUT de
 * un cliente); ahora el sync de perfiles también escribe, y entre su lectura y
 * su escritura no puede colarse un PUT.
 */
let storeChain = Promise.resolve()
function withStoreLock(fn) {
  const run = storeChain.then(fn, fn)
  storeChain = run.catch(() => {})
  return run
}

/** El store parseado, o uno vacío si todavía no hay nada. */
async function readStoreJson() {
  const current = await readStore()
  if (!current) return { coffees: [], recipes: [], brews: [] }
  return JSON.parse(current.text)
}

/** Los perfiles y las notas de shot nunca se pierden en un PUT: ver records.mjs. */
async function keepServerRecords(raw) {
  const current = await readStoreJson().catch(() => ({}))
  return keepRecords(current, raw)
}

/** Guarda la versión anterior antes de pisarla, y poda las más viejas. */
async function archivePrevious() {
  try {
    await mkdir(HISTORY, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    await copyFile(STORE_FILE, join(HISTORY, `cafriend-${stamp}.json`))
    const files = (await readdir(HISTORY)).filter((f) => f.endsWith('.json')).sort()
    for (const old of files.slice(0, Math.max(0, files.length - HISTORY_KEEP))) {
      await unlink(join(HISTORY, old)).catch(() => {})
    }
  } catch {
    // Que no haya historial todavía (primer PUT) no es un error.
  }
}

// ── helpers HTTP ─────────────────────────────────────────────────────────────

function cors(req, res) {
  const origin = req.headers.origin
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,PUT,POST,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,if-match')
  res.setHeader('Access-Control-Max-Age', '86400')
}

function json(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(text)
}

function authorized(req) {
  const header = req.headers.authorization ?? ''
  return header === `Bearer ${TOKEN}`
}

function readBody(req) {
  return new Promise((ok, fail) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > MAX_BODY) {
        fail(new Error('too-large'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => ok(Buffer.concat(chunks).toString('utf8')))
    req.on('error', fail)
  })
}

/** Mismo criterio que parseBackup() en el cliente: no escribir basura. */
function looksLikeStore(raw) {
  return !!raw && typeof raw === 'object' && ('coffees' in raw || 'recipes' in raw)
}

// ── estáticos ────────────────────────────────────────────────────────────────

async function serveStatic(req, res, pathname) {
  const rel = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '')
  let file = resolve(join(WEB, rel))
  // resolve() ya colapsó los `..`: si quedó afuera de /web, es un intento de fuga.
  if (!file.startsWith(resolve(WEB))) return json(res, 403, { error: 'forbidden' })

  let info = await stat(file).catch(() => null)
  if (info?.isDirectory()) {
    file = join(file, 'index.html')
    info = await stat(file).catch(() => null)
  }
  // SPA: cualquier ruta desconocida devuelve el index y el cliente resuelve.
  if (!info?.isFile()) {
    file = join(WEB, 'index.html')
    info = await stat(file).catch(() => null)
    if (!info?.isFile()) return json(res, 404, { error: 'sin web deployada' })
  }

  res.writeHead(200, {
    'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': HASHED.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  if (req.method === 'HEAD') return res.end()
  createReadStream(file).pipe(res)
}

/**
 * Solo lo que trae hash en el nombre (todo lo de `assets/`, y
 * `workbox-<hash>.js`) se cachea para siempre: un deploy les cambia el nombre. Todo lo demás se
 * revalida: el index, que apunta a los assets nuevos, y sobre todo `sw.js` y
 * `registerSW.js`, que tienen siempre el mismo nombre y son los que avisan
 * que hay una versión nueva.
 */
const HASHED = /[/\\]assets[/\\]|[/\\]workbox-[0-9a-f]+\.js$/

// ── GaggiMate ────────────────────────────────────────────────────────────────

const machine = createMachine(GAGGIMATE_HOST)
const shots = createShots({ dataDir: DATA, machine })
const profileSync = createProfileSync({
  dataDir: DATA,
  machine,
  store: {
    withLock: withStoreLock,
    read: readStoreJson,
    write: (store) => writeStore(JSON.stringify(store, null, 2)),
  },
})

async function machineRoute(req, res, pathname, searchParams) {
  if (pathname === '/shots' && req.method === 'GET') return json(res, 200, shots.list())

  if (pathname === '/shots/refresh' && req.method === 'POST') {
    const added = await shots.refresh()
    return json(res, 200, { added, ...shots.list() })
  }

  if (pathname.startsWith('/shots/') && req.method === 'GET') {
    const detail = await shots.detail(decodeURIComponent(pathname.slice('/shots/'.length)))
    return detail ? json(res, 200, detail) : json(res, 404, { error: 'no existe ese shot' })
  }

  if (pathname === '/machine/profiles/plan' && req.method === 'GET') {
    return json(res, 200, await profileSync.status(searchParams.get('cached') !== '1'))
  }

  if (pathname === '/machine/profiles/apply' && req.method === 'POST') {
    let body
    try {
      body = JSON.parse(await readBody(req))
    } catch {
      return json(res, 400, { error: 'el cuerpo no es JSON válido' })
    }
    try {
      return json(res, 200, await profileSync.apply(body?.actions ?? {}))
    } catch (err) {
      return json(res, 503, { error: `la máquina ${machine.why(err)}` })
    }
  }

  res.writeHead(405)
  return res.end()
}

// ── server ───────────────────────────────────────────────────────────────────

const server = createServer(async (req, res) => {
  cors(req, res)
  const { pathname, searchParams } = new URL(req.url ?? '/', 'http://localhost')

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    return res.end()
  }

  if (pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
    return res.end('ok')
  }

  if (pathname === '/store') {
    if (!authorized(req)) return json(res, 401, { error: 'token inválido' })

    if (req.method === 'GET') {
      const current = await readStore()
      if (!current) return json(res, 200, { rev, updatedAt: null, store: null })
      let store
      try {
        store = JSON.parse(current.text)
      } catch {
        // El archivo quedó corrupto (editado a mano, disco). Mejor avisar que
        // devolver null, que el cliente leería como "servidor vacío" y pisaría.
        return json(res, 500, { error: 'el JSON del servidor no es válido' })
      }
      return json(res, 200, { rev, updatedAt: current.updatedAt, store })
    }

    if (req.method === 'PUT') {
      let text
      try {
        text = await readBody(req)
      } catch {
        return json(res, 413, { error: 'cuerpo demasiado grande' })
      }

      let raw
      try {
        raw = JSON.parse(text)
      } catch {
        return json(res, 400, { error: 'el cuerpo no es JSON válido' })
      }
      if (!looksLikeStore(raw)) return json(res, 400, { error: 'no parece un store de CaFriend' })

      const expected = Number(req.headers['if-match'])
      if (!Number.isFinite(expected)) return json(res, 428, { error: 'falta el header If-Match' })

      return withStoreLock(async () => {
        if (expected !== rev) return json(res, 409, { error: 'revisión desactualizada', rev })
        const body = await keepServerRecords(raw)
        const next = await writeStore(JSON.stringify(body, null, 2))
        console.log(
          `PUT /store → rev ${next} · ${body.coffees?.length ?? 0} cafés · ${body.recipes?.length ?? 0} recetas · ${body.brews?.length ?? 0} preparaciones · ${body.profiles?.length ?? 0} perfiles`,
        )
        return json(res, 200, { rev: next })
      })
    }

    res.writeHead(405, { Allow: 'GET, PUT, OPTIONS' })
    return res.end()
  }

  if (pathname === '/shots' || pathname.startsWith('/shots/') || pathname.startsWith('/machine/')) {
    if (!authorized(req)) return json(res, 401, { error: 'token inválido' })
    try {
      return await machineRoute(req, res, pathname, searchParams)
    } catch (err) {
      console.error(`${req.method} ${pathname}:`, err)
      return json(res, 500, { error: err?.message || 'error interno' })
    }
  }

  if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, pathname)

  res.writeHead(405, { Allow: 'GET, HEAD, OPTIONS' })
  res.end()
})

await loadRev()
await shots.load()
if (GAGGIMATE_HOST) shots.start()
else console.log('cafriend-sync: sin GAGGIMATE_HOST, no se copian shots')
server.listen(PORT, () => console.log(`cafriend-sync escuchando en :${PORT} · rev ${rev} · máquina ${GAGGIMATE_HOST || '—'}`))
