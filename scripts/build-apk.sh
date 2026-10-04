#!/usr/bin/env bash
#
# Compila el APK de CaFriend.
#
# Espera un JDK 21 y un SDK de Android instalados en ~/android-tools (ver el
# README). Si los tenés en otro lado, exportá JAVA_HOME y ANDROID_HOME antes
# de llamarlo y el script los respeta.
#
# Normalmente no se llama directo: `npm run build:apk` hace el build web, el
# sync de Capacitor y después esto.
set -euo pipefail

TOOLS="${CAFRIEND_ANDROID_TOOLS:-$HOME/android-tools}"
# Capacitor 8 compila contra Java 21; con 17 falla en "invalid source release: 21".
export JAVA_HOME="${JAVA_HOME:-$TOOLS/jdk-21.0.12+8}"
export ANDROID_HOME="${ANDROID_HOME:-$TOOLS/sdk}"
export PATH="$JAVA_HOME/bin:$PATH"

# Cache de Gradle propia del proyecto. La de ~/.gradle quedó con un archivo
# ilegible ("Bad message": corrupción del filesystem) que ni se puede borrar,
# y Gradle fallaba al leerla. Mantenerla acá también deja todo el toolchain
# en una sola carpeta descartable.
export GRADLE_USER_HOME="${GRADLE_USER_HOME:-$TOOLS/gradle-home}"

if [ ! -x "$JAVA_HOME/bin/java" ]; then
  echo "No encuentro un JDK en $JAVA_HOME" >&2
  echo "Instalalo con las instrucciones del README o exportá JAVA_HOME." >&2
  exit 1
fi

if [ ! -d "$ANDROID_HOME/platforms" ]; then
  echo "No encuentro el SDK de Android en $ANDROID_HOME" >&2
  exit 1
fi

cd "$(dirname "$0")/.."
./android/gradlew -p android --no-daemon assembleDebug

APK="android/app/build/outputs/apk/debug/app-debug.apk"
mkdir -p dist-apk
cp "$APK" dist-apk/cafriend.apk
# El del raíz es el que se versiona y se descarga desde GitHub: se mantiene
# en sincronía acá para no publicar nunca un binario viejo.
cp "$APK" cafriend.apk

echo
echo "APK listo: cafriend.apk ($(du -h cafriend.apk | cut -f1))"
