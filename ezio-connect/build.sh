#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_SDK_ROOT:?Set the Android SDK path}"
: "${EZIO_SIGNING_DIR:?Set the directory containing the signing files}"
: "${EZIO_SUPABASE_URL:?Set the Supabase project HTTPS URL}"
tools="$ANDROID_SDK_ROOT/android-15"
platform="$ANDROID_SDK_ROOT/android-35/android.jar"
key="$(cat "$EZIO_SIGNING_DIR/publishable.txt")"
[[ "$key" =~ ^sb_publishable_[a-zA-Z0-9_-]+$ ]]
[[ "$EZIO_SUPABASE_URL" =~ ^https://[a-z0-9-]+\.supabase\.co$ ]]
build="$(mktemp -d "$PWD/build-stage.XXXXXXXX")"
trap 'rm -rf -- "$build"' EXIT
mkdir -p build "$build/generated" "$build/classes" "$build/dex"
cat > "$build/generated/Config.java" <<CONFIG
package de.financehq.ezio;
final class Config {
    static final String SUPABASE_URL = "$EZIO_SUPABASE_URL";
    static final String PUBLISHABLE_KEY = "$key";
}
CONFIG
python - "$platform" "$build/android-api.jar" <<'STUBS'
import sys
from zipfile import ZipFile
with ZipFile(sys.argv[1]) as source, ZipFile(sys.argv[2], "w") as target:
    for name in source.namelist():
        if name.endswith(".class") and name.startswith(("android/", "org/json/")):
            target.writestr(name, source.read(name))
STUBS
java -jar "$ANDROID_SDK_ROOT/ecj.jar" -17 -proc:none -classpath "$build/android-api.jar" \
  -d "$build/classes" src/de/financehq/ezio/*.java "$build/generated/Config.java"
mapfile -d '' class_files < <(find "$build/classes" -name '*.class' -print0 | sort -z)
"$tools/d8" --min-api 33 --lib "$platform" --output "$build/dex" "${class_files[@]}"
"$tools/aapt2" compile --dir res -o "$build/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest AndroidManifest.xml -o "$build/unsigned.apk" "$build/resources.zip"
python - "$build/unsigned.apk" "$build/dex/classes.dex" <<'PY'
import sys
from zipfile import ZipFile, ZIP_DEFLATED
with ZipFile(sys.argv[1], "a", compression=ZIP_DEFLATED) as apk:
    apk.write(sys.argv[2], "classes.dex")
PY
"$tools/zipalign" -f -p 4 "$build/unsigned.apk" "$build/aligned.apk"
"$tools/apksigner" sign --ks "$EZIO_SIGNING_DIR/release.p12" --ks-key-alias ezio-release \
  --ks-pass "file:$EZIO_SIGNING_DIR/signing-password.txt" \
  --out build/Ezio-Connect-1.3.2.apk "$build/aligned.apk"
"$tools/apksigner" verify --verbose --print-certs build/Ezio-Connect-1.3.2.apk
