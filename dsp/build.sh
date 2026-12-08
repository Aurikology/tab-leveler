#!/usr/bin/env bash
# Native build + tests on Linux/macOS (the Windows twin is build.cmd).
set -euo pipefail
cd "$(dirname "$0")"
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release >/dev/null
cmake --build build -j
./build/test_leveler
