#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// Migración única desde el viejo gaggimate-editor (contenedor de :8085).
//
//   shots <dataDir> <backupDir>
//       Copia el respaldo de shots (NNNNNN.slog + index.bin + notes.json) al
//       historial de cafriend-sync. Correrlo con el server NUEVO detenido o
//       antes de deployarlo: escribe /data/shots/index.json, que el server
//       tiene en memoria.
//
//   profiles <url> <profilesDir>        (token en $CAFRIEND_TOKEN)
//       Pasa los perfiles de profiles/*.json al store, con su id de máquina, y
//       los de profiles/archivo/ como archivados. Escribe por la API, así que
//       el server puede estar andando. Es idempotente: no duplica un perfil
//       cuyo id de máquina ya esté en el store.
// ─────────────────────────────────────────────────────────────────────────────
import { randomUUID } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { localForm } from './machine.mjs'
import { parseIndex } from './shotlog.mjs'
import { createShots } from './shots.mjs'

const [mode, ...args] = process.argv.slice(2)

async function migrateShots(dataDir, backupDir) {
  const shots = createShots({ dataDir, machine: { host: '', why: (e) => e.message }, log: console.log })
  await shots.load()
  let notes = {}
  try {
    notes = JSON.parse(await readFile(join(backupDir, 'notes.json'), 'utf8'))
  } catch {
    /* sin notas */
  }
  let ratings = new Map()
  try {
    ratings = new Map(parseIndex(await readFile(join(backupDir, 'index.bin'))).entries.map((e) => [e.id, e.rating]))
  } catch {
    /* sin índice */
  }
  const files = (await readdir(backupDir)).filter((f) => /^\d{6}\.slog$/.test(f)).sort()
  let added = 0
  for (const f of files) {
    const id = Number(f.slice(0, 6))
    try {
      const uid = await shots.ingest(await readFile(join(backupDir, f)), {
        id,
        rating: ratings.get(id) ?? 0,
        notes: notes[String(id)] ?? null,
      })
      if (uid) added++
    } catch (err) {
      console.log(`  ${f}: ${err.message}`)
    }
  }
  await shots.save()
  console.log(`shots: ${added} importados de ${files.length} archivos`)
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

async function migrateProfiles(url, profilesDir) {
  const token = process.env.CAFRIEND_TOKEN
  if (!token) throw new Error('falta CAFRIEND_TOKEN')
  const headers = { Authorization: `Bearer ${token}` }

  const res = await fetch(`${url}/store`, { headers })
  if (!res.ok) throw new Error(`GET /store → ${res.status}`)
  const { rev, store } = await res.json()
  if (!store) throw new Error('el server no tiene store: abrí la app una vez antes')

  const profiles = Array.isArray(store.profiles) ? [...store.profiles] : []
  const known = new Set(profiles.map((p) => p.machineId).filter(Boolean))
  const now = new Date().toISOString()
  let active = 0
  let archived = 0

  for (const f of (await readdir(profilesDir)).filter((x) => x.endsWith('.json')).sort()) {
    const data = await readJson(join(profilesDir, f))
    if (!data || typeof data !== 'object' || !Array.isArray(data.phases)) continue
    if (data.id && known.has(data.id)) continue
    const created = (await stat(join(profilesDir, f))).mtime.toISOString()
    profiles.push({
      id: randomUUID(),
      ...(data.id ? { machineId: data.id } : {}),
      profile: localForm(data),
      createdAt: created,
      updatedAt: now,
    })
    if (data.id) known.add(data.id)
    active++
  }

  const archiveDir = join(profilesDir, 'archivo')
  let archiveFiles = []
  try {
    archiveFiles = (await readdir(archiveDir)).filter((x) => x.endsWith('.json')).sort()
  } catch {
    /* sin archivo */
  }
  for (const f of archiveFiles) {
    const entry = await readJson(join(archiveDir, f))
    const data = entry?.profile
    if (!data || !Array.isArray(data.phases)) continue
    const at = entry.archived?.at ? new Date(entry.archived.at).toISOString() : now
    profiles.push({
      id: randomUUID(),
      // El id de máquina se conserva para que los shots viejos encuentren su
      // perfil. No interfiere con el sync: los archivados no participan, y al
      // restaurar uno cuyo id ya usa un perfil activo, vuelve sin id.
      ...(data.id ? { machineId: data.id } : {}),
      profile: localForm(data),
      createdAt: at,
      updatedAt: now,
      deletedAt: at,
    })
    archived++
  }

  const put = await fetch(`${url}/store`, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json', 'If-Match': String(rev) },
    body: JSON.stringify({ ...store, profiles }),
  })
  if (!put.ok) throw new Error(`PUT /store → ${put.status} ${await put.text()}`)
  console.log(`perfiles: ${active} activos y ${archived} archivados → rev ${(await put.json()).rev}`)
}

try {
  if (mode === 'shots' && args.length === 2) await migrateShots(args[0], args[1])
  else if (mode === 'profiles' && args.length === 2) await migrateProfiles(args[0].replace(/\/+$/, ''), args[1])
  else {
    console.error('uso: migrate-gaggimate-editor.mjs shots <dataDir> <backupDir>')
    console.error('     CAFRIEND_TOKEN=… migrate-gaggimate-editor.mjs profiles <url> <profilesDir>')
    process.exit(2)
  }
} catch (err) {
  console.error(`error: ${err.message}`)
  process.exit(1)
}
