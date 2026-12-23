#!/usr/bin/env bash
set -euo pipefail
if [[ "$(uname -s)" != Darwin ]]; then
  echo 'macOS 构建必须在 Mac 上执行，需要 Xcode Command Line Tools。' >&2
  exit 1
fi
cd "$(dirname "$0")/../desktop"
mkdir -p build/tools
GOBIN="$PWD/build/tools" go install github.com/wailsapp/wails/v2/cmd/wails@v2.10.2
./build/tools/wails build -platform "darwin/$(go env GOARCH)"
echo '产物位于 desktop/build/bin；签名、公证和 macOS 实机验收尚需单独完成。'
