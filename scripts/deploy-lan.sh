#!/usr/bin/env bash
#
# Publica CaFriend en el servidor de casa (stack cafriend-sync), para abrirla
# desde la PC o cualquier navegador de la LAN.
#
#   https://cafriend.gonzacarv.duckdns.org
#
# Son archivos estáticos sobre un bind mount: no hace falta reconstruir la
# imagen ni reiniciar el contenedor. El build va con service worker a
# propósito, así la app sigue abriendo si el servidor está caído.
#
# Si el stack está en otro lado, exportá CAFRIEND_LAN_DIR.
set -euo pipefail

cd "$(dirname "$0")/.."

DEST="${CAFRIEND_LAN_DIR:-/data/docker/cafriend-sync/web}"

if [ ! -d "$DEST" ]; then
  echo "No existe $DEST" >&2
  echo "Levantá el stack cafriend-sync o exportá CAFRIEND_LAN_DIR." >&2
  exit 1
fi

npm run build:lan

# --delete para que no queden assets viejos con hash huérfano acumulándose.
# Si no hay rsync, un borrado + copia hace lo mismo.
if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete dist/ "$DEST/"
else
  find "$DEST" -mindepth 1 -delete
  cp -r dist/. "$DEST/"
fi

echo "Deployado en $DEST"

# El server (server/*.mjs) va a ./app del stack, que el contenedor monta de
# solo lectura. A diferencia de la web, el código nuevo solo corre después de
# reiniciar el contenedor: se reinicia únicamente si algún archivo cambió.
APP="${CAFRIEND_APP_DIR:-$(dirname "$DEST")/app}"
if [ -d "$APP" ]; then
  changed=0
  for f in server/*.mjs; do
    name=$(basename "$f")
    if ! cmp -s "$f" "$APP/$name"; then
      cp "$f" "$APP/$name"
      changed=1
      echo "server: $name"
    fi
  done
  if [ "$changed" = 1 ]; then
    docker restart cafriend-sync >/dev/null && echo "cafriend-sync reiniciado"
  else
    echo "server sin cambios"
  fi
fi
echo "Abrí https://cafriend.gonzacarv.duckdns.org (o http://10.11.12.50:8095)"
