#!/bin/bash
# Builds Cloudtune.ipa on Windows with open-source tools only:
#   node (web resources from ../src) + Python/Pillow (icons) on Windows,
#   Theos + LLVM iOS toolchain + ldid inside WSL (Ubuntu) for the native app.
# Run from Git Bash:  bash ios/build-ios.sh      (first time: it installs the toolchain in WSL)
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE"
node build-web.js
python make-icons.py

WIN_DIR="$(cygpath -m "$HERE" 2>/dev/null || echo "$HERE")"
WSL_DIR="$(MSYS_NO_PATHCONV=1 wsl -d Ubuntu -u root -- wslpath -a "$WIN_DIR" | tr -d '\r')"
MSYS_NO_PATHCONV=1 wsl -d Ubuntu -u root -- bash "$WSL_DIR/build-wsl.sh" "$WSL_DIR"
VERSION="$(node -p "require('../package.json').version")"
mkdir -p "$HERE/../dist"
for f in "$HERE"/out/*.ipa; do mv -f "$f" "$HERE/../dist/Cloudtune-$VERSION.ipa"; done
rmdir "$HERE/out" 2>/dev/null || true
echo "Built dist/Cloudtune-$VERSION.ipa"
