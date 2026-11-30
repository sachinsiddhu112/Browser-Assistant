#!/usr/bin/env bash
# Run with wasi-sdk 25.0 and Flite git revision 6c9f20dc915b17f5619340069889db0aa007fcdc.
set -euo pipefail
: "${FLITE:?set FLITE to the upstream checkout}"
: "${WASI_SDK:?set WASI_SDK to the extracted SDK directory}"
root="$(cd "$(dirname "$0")/.." && pwd)"
FLITE="$(cd "$FLITE" && pwd)"
WASI_SDK="$(cd "$WASI_SDK" && pwd)"
(cd "$FLITE"; ./configure --host=wasm32-wasi CC="$WASI_SDK/bin/clang" AR="$WASI_SDK/bin/llvm-ar" RANLIB="$WASI_SDK/bin/llvm-ranlib"; make -j "${JOBS:-1}")
lib="$(dirname "$(find "$FLITE/build" -name libflite_cmu_us_slt.a -print -quit)")"
out="$root/apps/extension/public/voice"
mkdir -p "$out"
for voice in slt rms; do
 asset=assistant-voice
 [[ "$voice" == slt ]] || asset=assistant-voice-rms
 "$WASI_SDK/bin/clang" --sysroot="$WASI_SDK/share/wasi-sysroot" -mexec-model=reactor -O2 -DDIE_ON_ERROR -DCST_NO_SOCKETS -DWASM32_WASI -DASSISTANT_VOICE="register_cmu_us_$voice" -I"$FLITE/include" \
  -Wl,--strip-all -Wl,--export=voice_text -Wl,--export=voice_synthesize -Wl,--export=voice_samples -Wl,--export=voice_rate -Wl,--export=voice_release \
  "$root/tools/assistant-voice.c" -L"$lib" "-lflite_cmu_us_$voice" -lflite_usenglish -lflite_cmulex -lflite -lm -o "$out/$asset.wasm.tmp"
 mv "$out/$asset.wasm.tmp" "$out/$asset.wasm"
done
cp "$FLITE/COPYING" "$out/FLITE-LICENSE.txt"
