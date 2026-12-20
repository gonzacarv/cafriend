# GaggiMate en CaFriend

La pestaña **Cafetera** muestra los shots reales de una Gaggia Classic Pro con
[GaggiMate](https://github.com/jniebuhr/gaggimate) y edita sus perfiles. Reemplaza
a un editor de perfiles aparte que corría en otro contenedor (`gaggimate-editor`):
su lógica de sincronización está portada acá y su contenido se migró.

La app nunca habla con la máquina. Se sirve por HTTPS (APK y dominio propio), y
desde ahí el navegador no puede abrir `ws://` ni `http://` a una IP de la red
local. Habla con el servidor de sync, que está en la misma LAN que la máquina.

```
teléfono / PC ──HTTPS──▶ cafriend-sync ──HTTP + WS──▶ GaggiMate (ESP32)
                         data/cafriend.json   (store: perfiles y notas de shot)
                         data/shots/          (copia de los .slog)
                         data/gaggimate/      (base del sync de perfiles)
```

## Dónde está cada cosa

| Archivo | Qué hace |
| --- | --- |
| [`server/server.mjs`](../server/server.mjs) | El servidor de sync: `/store` y las rutas de abajo. Lee `GAGGIMATE_HOST` del entorno. |
| [`server/machine.mjs`](../server/machine.mjs) | Cliente de la máquina: `/api/status`, historial por HTTP y pedidos por WebSocket con `rid`. Un candado (`exclusive`) evita dos conversaciones a la vez con el ESP32. |
| [`server/shotlog.mjs`](../server/shotlog.mjs) | Parser de `index.bin` y `.slog` (v5 a v8) y resumen de cada shot. Puro, con tests sobre `.slog` reales en `server/fixtures/`. |
| [`server/shots.mjs`](../server/shots.mjs) | Copia de shots: cada 60 s mira si la máquina está prendida y baja los que falten. |
| [`server/profiles.mjs`](../server/profiles.mjs) | Motor de sync de perfiles: forma canónica, hash, `plan()` y `apply()`. |
| [`server/migrate-gaggimate-editor.mjs`](../server/migrate-gaggimate-editor.mjs) | Migración única desde el editor viejo. Ya se corrió (2026-12-19); queda como referencia. |
| [`src/lib/gaggimate.ts`](../src/lib/gaggimate.ts) | Cliente de esas rutas y tipos compartidos con la UI. |
| [`src/lib/gmprofile.ts`](../src/lib/gmprofile.ts) | Modelo de perfil para el editor: modos de bomba, curva objetivo, ventana de tiempo de la descripción. |
| [`src/lib/dialin.ts`](../src/lib/dialin.ts) | Diagnóstico de molienda de un shot. |
| [`src/features/machine/`](../src/features/machine/) | La pestaña: lista y detalle de shots, gráficos, editor de perfiles y hoja de sincronización. |

Rutas, todas con el token del sync:

| Ruta | |
| --- | --- |
| `GET /shots` | Resúmenes de todos los shots, las copias de perfil con que se hicieron y el estado de la máquina. |
| `POST /shots/refresh` | Lee la máquina ahora, sin esperar al minuto. |
| `GET /shots/:uid` | Un shot con sus fases y las series para el gráfico. |
| `GET /machine/profiles/plan` | Compara los perfiles de la app con los de la máquina. `?cached=1` usa la última lista leída, sin tocar el ESP32. |
| `POST /machine/profiles/apply` | Ejecuta las acciones elegidas y escribe el resultado en el store (`rev + 1`). |

## Shots

- Se guardan como archivos, fuera del store sincronizado: son cientos de KB y no
  se editan. Lo que sí se edita (café, molienda, dosis, sabor, puntaje y nota)
  es un `ShotNote` en el store, con el mismo `uid` que el shot, y se fusiona
  entre dispositivos como todo lo demás.
- `uid = <epoch>-<id>`: después de una OTA que borra el historial, los ids de la
  máquina vuelven a empezar.
- Al copiar un shot se guarda también el perfil con que se hizo, por hash. La
  máquina conserva el `id` de un perfil al renombrarlo, así que la copia solo se
  toma si el nombre coincide con el del shot.
- La app cachea la última lista en `localStorage` para mostrarla sin conexión.

### Diagnóstico

[`dialin.ts`](../src/lib/dialin.ts) dice si conviene moler más fino o más grueso.
Las señales, de más fuerte a más débil:

1. **El sabor manda.** Ácido → más fino; amargo → más grueso; equilibrado → en
   punto. Si contradice al tiempo, gana el sabor y se dice por qué.
2. **Fase por flujo con la presión pegada al tope** la mitad del tiempo o más,
   y el flujo por debajo del objetivo: la pastilla frena más de lo que el perfil
   espera → más grueso.
3. **Fase por presión que no llega a la presión** porque ya alcanzó el tope de
   flujo → más fino.
4. **La última fase llegó a su tope de tiempo** sin llegar al peso → más grueso.
5. **Tiempo desde la primera gota** (peso ≥ 1 g) contra la ventana de la
   descripción del perfil (`15-20 s`), con 1 s de margen → señal media.

No se diagnostica un shot de menos de 15 g, uno de un perfil utilitario, ni uno
cortado a mano antes del 70 % del peso. El café sugerido para anotar es el del
cambio de molienda más cercano (±3 h), y la molienda sugerida es la vigente a la
hora del shot.

## Perfiles

Viven en el store (`profiles`), así que se crean y editan sin la máquina, en
cualquier dispositivo y sin conexión. Se suben cuando se sincroniza.

- `MachineProfile.profile` es el JSON del firmware sin `id`, `favorite` ni
  `selected`. El `id` de la máquina va aparte, en `machineId`.
- Archivar pone `deletedAt` (no se borra nada) y se restaura desde la app. Al
  restaurar uno cuyo `machineId` ya usa otro perfil activo, vuelve sin vínculo,
  como perfil nuevo.
- Los archivados conservan su `machineId` para que los shots viejos encuentren
  su perfil, pero no participan del sync.

### Sincronización con la máquina

Port de `sync.py` del editor viejo. Todo se compara por `phash()`: el sha1 de la
forma canónica, que replica `parseProfile` → `writeProfile` del firmware
(valores por defecto, bomba entera, redondeo a 3 decimales). Nunca por el JSON
crudo.

`plan()` cruza tres cosas: los perfiles de la app, los de la máquina y la
**base** (hash por id de máquina del último sync, en
`data/gaggimate/profile-base.json`). Cada perfil queda en un estado, con una
acción por defecto y las permitidas:

| Estado | Qué pasó | Por defecto | También |
| --- | --- | --- | --- |
| `synced` | Iguales | — | |
| `local` | Cambió en la app | subir | traer, nada |
| `remote` | Cambió en la máquina | traer | subir, nada |
| `conflict` | Cambió en los dos | nada | traer, subir |
| `link` | Iguales pero sin vínculo (se vinculan por nombre exacto) | traer | subir, nada |
| `new-local` | Solo en la app | subir | archivar, nada |
| `new-remote` | Solo en la máquina, sin archivado en la app | traer | borrar de la máquina, nada |
| `deleted-local` | Archivado en la app (mismo id **y** mismo título) | borrar de la máquina | traer, nada |
| `deleted-remote` | Borrado en la máquina | archivar | subir, nada |

Borrar de la máquina tiene tres trabas, por lo que pasó el 2026-12-20: una
pestaña con datos que había dejado la versión anterior de la app subió el store
sin perfiles, el plan tomó la ausencia como borrado y se borraron cinco perfiles
de la máquina (se restauraron con sus mismos ids).

- El server nunca deja que un PUT achique `profiles` ni `shotNotes`
  ([`server/records.mjs`](../server/records.mjs)): se fusionan siempre.
- Solo es `deleted-local` si hay un archivado explícito de ese perfil. Que la app
  no lo tenga es `new-remote`, y se propone traerlo.
- En la app, aplicar un borrado pide un segundo toque con el número a la vista.

Tampoco se puede borrar el perfil seleccionado en la máquina. Después de subir o
traer, la app guarda la forma que devolvió el firmware, así los dos lados quedan
idénticos.

En la app, **Sincronizar con la cafetera** primero sube el store al servidor,
después muestra el plan, aplica lo elegido y vuelve a sincronizar el store.

### Convenciones

- **Perfiles por estilo, no por café** (Clasico, Oscuro, Blooming, Turbo…). Todos
  cortan por peso, salvo uno manual explícito. El peso se ajusta por shot con el
  +/− de la pantalla.
- **`label` y nombres de fase solo en ASCII.** La pantalla usa las fuentes
  Montserrat de LVGL, sin tildes ni ñ: por eso "Clasico" y las fases en inglés.
  El editor avisa.
- La `description` no se ve en la pantalla y puede tener tildes. Formato:
  `Tueste - Molienda - Tiempo - Ratio`. El tiempo (`15-20 s`) es la ventana
  contra la que se diagnostica cada shot.
- **Temperatura por perfil, no por fase** (`temperature: 0` en las fases): la
  caldera de la GCP no llega a seguir un cambio dentro de un shot de 30 s.
- Los utilitarios (limpieza, backflush) llevan `utility: true`: la máquina los
  muestra aparte y no se diagnostican. El Flush ya viene en el firmware.
- Al modificar un perfil existente se conserva su `id`, para no perder favoritos
  ni el orden en la máquina.

En la máquina, `GET /api/settings` tiene `temperatureOffset` (con 15, la caldera
apunta a la temperatura del perfil + 15 °C y el número del perfil es más o menos
el agua en el café) y `brewDelay`, la compensación de goteo del corte por peso,
que se autocalibra con `delayAdjust`.

## Formato de perfil

Verificado contra el firmware (`src/display/models/profile.h`) y la máquina real.

- Obligatorios: `label`, `type` (`"pro"` | `"standard"`) y `phases` no vacío. Sin
  ellos, el firmware descarta el perfil.
- Fase: `phase` (`"preinfusion"` | `"brew"`), `valve` (0/1), `duration` en
  segundos (es el tope si hay `targets`) y `temperature` (0 = la del perfil).
- `pump` es un **entero** 0–100 (0 = apagada, >0 = potencia %; tiene que ser
  entero o el firmware lo lee como objeto) o `{target, pressure, flow}`. Solo
  `"pressure"` cuenta como presión; cualquier otro `target` es flujo. El campo
  que no es objetivo es el tope (0 = sin tope), y -1 = mantener el valor anterior.
- `transition`: `type` ∈ `instant|linear|ease-in|ease-out|ease-in-out`,
  `duration` y `adaptive` (por defecto `false`).
- `targets[]` (corte de fase): `type` ∈ `volumetric|pressure|flow|pumped`,
  `operator` ∈ `gte|lte`, `value`. Sin `targets`, la fase corta por `duration`.
  Un perfil de corte manual termina con una fase sin `volumetric` y `duration`
  larga.
- El firmware 1.8.1 no tiene `dose` ni el target `ratio`.
- En un perfil volumétrico, el +/− de la pantalla cambia el peso de a 1 g solo
  en memoria: se pierde al reseleccionar el perfil o al subir cualquier perfil.

## Protocolo

Es un ESP32: no hay SSH. Todo es HTTP y un WebSocket en `ws://<ip>/ws`
(`WebSocketHandler.cpp` del firmware).

- Pedido `{"tp": "req:profiles:<acción>", "rid": "<único>", ...}` y respuesta
  `{"tp": "res:profiles:<acción>", "rid": ..., "error"?}`. Por el mismo socket
  llegan `evt:status` periódicos, que se ignoran.
- Acciones: `list` (`minimal:true` da solo `id` y `label`), `load {id}`,
  `save {profile}`, `delete {id}`, `select {id}`, `favorite {id}`,
  `unfavorite {id}` y `reorder {order: [ids]}`.
- `save` sin `id` crea un perfil con un id corto y lo marca favorito. Con `id`,
  lo sobrescribe (o lo crea con ese id). Durante una OTA responde
  `error: "Update in progress"`.
- Notas de un shot: `req:history:notes:get {id}`.
- `GET /api/status` devuelve `{mode, tt, ct}`: sirve de ping.

## Historial de shots (firmware 1.8.1)

Formato en `src/display/models/shot_log_format.h` del firmware.

`GET /api/history/index.bin`: cabecera de 32 bytes (`SIDX`) y entradas de 128
bytes: id, epoch, duración en ms, peso × 10 (u16), rating (u8), flags (u8),
`profileId` en el byte 16 (32 bytes) y `profileName` en el 48. Flags: completo y
borrado, y si tiene notas.

`GET /api/history/<id de 6 dígitos>.slog`: cabecera de 512 bytes.

| Offset | Campo |
| --- | --- |
| 0 | magic |
| 4 | versión |
| 5 | tamaño de muestra |
| 6 | tamaño de cabecera |
| 8 | intervalo de muestreo (ms) |
| 12 | máscara de campos |
| 16 | cantidad de muestras |
| 20 | duración (ms) |
| 24 | epoch |
| 28 | `profileId` (32 B) |
| 60 | `profileName` (48 B) |
| 108 | peso final |
| 110 | hasta 12 transiciones de fase de 29 B: muestra (u16), número (u8), motivo (u8), nombre (25 B) |
| 458 | cantidad de fases |
| 459 | motivo de fin |

Muestras: v5 = 26 bytes (13 × u16; el tiempo es el índice × intervalo), v6 = 28,
v7 y v8 = 30 (tiempo en ms como u32, y `wp`). Campos: `tt`, `ct` (temperatura
objetivo y real; `ct` sin el offset), `tp`, `cp` (presión), `fl`, `tf`, `pf`,
`vf` (flujo; con signo), `v` (peso), `ev`, `pr` y `si`. En `si`, el bit 4 indica
grabación extendida: el goteo después de que paró la bomba.

## Antes de pasar a la 1.9.0

La 1.9.0 cambia el sistema de archivos de SPIFFS a LittleFS. **Sin tarjeta SD,
la OTA borra perfiles, historial y favoritos** (la configuración en NVS queda).

- Los shots ya están copiados en el servidor, y los `uid` no chocan aunque los
  ids vuelvan a 0.
- Los perfiles están en la app. Después de la OTA, el plan va a mostrar cada
  perfil como `deleted-remote`, con **archivar** como acción por defecto: hay que
  elegir **Subir a la máquina** en cada uno.
- El perfil seleccionado no se puede borrar: seleccionar uno propio antes.
- Los favoritos se marcan en la web de la máquina; `save` con `id` no los marca.
- La nightly agrega Backflush y Descale de sistema, que no se pueden borrar, y
  limita a 10 favoritos.
