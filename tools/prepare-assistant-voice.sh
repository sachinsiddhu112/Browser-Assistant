#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -f apps/extension/public/voice/assistant-voice.wasm && -f apps/extension/public/voice/assistant-voice-rms.wasm && -f apps/extension/public/voice/FLITE-LICENSE.txt ]]; then exit 0; fi
if [[ -n "${FLITE:-}" && -n "${WASI_SDK:-}" ]]; then exec bash tools/build-assistant-voice.sh; fi
if [[ "$(uname -s)-$(uname -m)" != Linux-x86_64 ]]; then
 echo 'Set FLITE (pinned Flite checkout) and WASI_SDK (wasi-sdk 25.0), then run this command again.' >&2
 exit 1
fi
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
download(){
 local url="$1" sha="$2" file="$3"
 curl --fail --location --silent --show-error --retry 2 "$url" -o "$scratch/$file.tgz"
 printf '%s  %s\n' "$sha" "$scratch/$file.tgz" | sha256sum -c -
 mkdir "$scratch/$file"
 tar -xzf "$scratch/$file.tgz" -C "$scratch/$file" --strip-components=1
}
download 'https://codeload.github.com/festvox/flite/tar.gz/6c9f20dc915b17f5619340069889db0aa007fcdc' \
 5d23a2c6248568708aff4996015baed49f02ccc2ec4de17de3b9e13b95491ce6 flite
download 'https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-25/wasi-sdk-25.0-x86_64-linux.tar.gz' \
 52640dde13599bf127a95499e61d6d640256119456d1af8897ab6725bcf3d89c wasi
FLITE="$scratch/flite" WASI_SDK="$scratch/wasi" bash tools/build-assistant-voice.sh
