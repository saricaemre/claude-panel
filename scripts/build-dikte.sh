#!/bin/bash
# Sesli dikte yardımcısını (native/dikte.swift) derler → native/build/dikte
# Gerekenler: Xcode ya da Command Line Tools (swiftc) ve macOS 26 SDK'sı. Çalıştırmak için macOS 26+.
set -e
cd "$(dirname "$0")/.."
OUT=native/build
mkdir -p "$OUT"
xcrun swiftc -O -parse-as-library -target "$(uname -m)-apple-macos26.0" -module-cache-path "$OUT/mc" \
  native/dikte.swift -o "$OUT/dikte"
echo "✓ $OUT/dikte"
