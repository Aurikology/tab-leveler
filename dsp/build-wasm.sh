#!/usr/bin/env bash
# Builds out/leveler.wasm (standalone, no JS glue) and checks it against the native build.
# Needs em++ on PATH (source emsdk_env.sh) and build.sh run first for parity_native.
# Keep the flags in step with build-wasm.cmd.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p out
em++ -O3 -std=c++17 -Iinclude src/leveler.cpp src/wasm_api.cpp -o out/leveler.wasm \
  --no-entry -sSTANDALONE_WASM -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=1MB -fno-exceptions \
  -sEXPORTED_FUNCTIONS=_tl_create,_tl_destroy,_tl_buffer,_tl_process,_tl_set_target,_tl_gain_db,_tl_limiter_db,_tl_input_momentary,_tl_input_short_term,_tl_latency_frames,_tl_reset,_malloc,_free
echo "leveler.wasm $(wc -c < out/leveler.wasm) bytes"
./build/parity_native out/native.f32
node tests/parity.mjs out/leveler.wasm out/native.f32
