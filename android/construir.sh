#!/usr/bin/env bash
# Construye AIFA-Ops.apk sin Android Studio ni Gradle.
#   ANDROID_TOOLS  carpeta con jdk/ y sdk/ (build-tools 34.0.0 y platforms/android-34)
#   LLAVE          archivo .jks   ·   LLAVE_CLAVE_ARCHIVO  archivo de texto con su contraseña
# La llave NUNCA va en el repositorio: sin ella no se pueden publicar actualizaciones.
set -euo pipefail
cd "$(dirname "$0")"
VERSION_CODIGO=${VERSION_CODIGO:-5}; VERSION=${VERSION:-1.4}
SITIO=${SITIO:-https://opn-nlu.com/}; BASE_DATOS=${BASE_DATOS:-https://fgstncvuuhpgyzmjceyr.supabase.co}
SALIDA=${SALIDA:-../descargas/AIFA-Ops.apk}
w() { cygpath -w "$1" 2>/dev/null || echo "$1"; }
export JAVA_HOME="$(w "$ANDROID_TOOLS/jdk")"; J="$ANDROID_TOOLS/jdk/bin"; B="$ANDROID_TOOLS/sdk/build-tools/34.0.0"
PLAT="$(w "$ANDROID_TOOLS/sdk/platforms/android-34/android.jar")"; O=${TRABAJO:-build}
rm -rf "$O"; mkdir -p "$O"/{gen/com/opnnlu/aifaops,cls,dex} "$(dirname "$SALIDA")"
cat > "$O/gen/com/opnnlu/aifaops/Config.java" <<JAVA
package com.opnnlu.aifaops;
final class Config { static final String SITIO = "$SITIO", BASE_DATOS = "$BASE_DATOS"; }
JAVA
"$B/aapt2" compile --dir res -o "$(w "$O")\\res.zip"
"$B/aapt2" link -I "$PLAT" --manifest AndroidManifest.xml --min-sdk-version 24 --target-sdk-version 34 \
  --version-code "$VERSION_CODIGO" --version-name "$VERSION" --java "$(w "$O/gen")" -o "$(w "$O")\\base.apk" "$(w "$O")\\res.zip" ${EXTRA_LINK:-}
"$J/javac" -nowarn -encoding UTF-8 -source 11 -target 11 -classpath "$PLAT" -d "$(w "$O/cls")" $(find src "$O/gen" -name '*.java') 2> "$O/javac.txt" || { cat "$O/javac.txt"; exit 1; }
"$J/java" -cp "$(w "$B/lib/d8.jar")" com.android.tools.r8.D8 --release --min-api 24 --lib "$PLAT" --output "$(w "$O/dex")" $(find "$O/cls" -name '*.class')
(cd "$O" && cp base.apk sin.apk && "$J/jar" uf sin.apk -C dex classes.dex)
[ -s "$O/dex/classes.dex" ] || { echo "No se compiló el código"; exit 1; }
"$B/zipalign" -f 4 "$O/sin.apk" "$O/alineada.apk"
"$J/java" -jar "$(w "$B/lib/apksigner.jar")" sign --min-sdk-version 23 --v1-signing-enabled true --ks "$(w "$LLAVE")" --ks-pass "file:$(w "$LLAVE_CLAVE_ARCHIVO")" --out "$(w "$SALIDA")" "$(w "$O/alineada.apk")"
rm -f "$SALIDA.idsig"
"$J/java" -jar "$(w "$B/lib/apksigner.jar")" verify --print-certs "$(w "$SALIDA")" | grep -i "sha-256 digest" | head -1
ls -la "$SALIDA"
