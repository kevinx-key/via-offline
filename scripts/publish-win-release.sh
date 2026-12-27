#!/bin/bash
# 发布 Windows 绿色版（单文件 exe）到 Cloudflare R2 + GitHub Release。
#
# 用法: scripts/publish-win-release.sh <version> "<release notes>"
# 例:   scripts/publish-win-release.sh 1.2.6 "修复 xxx"
#
# 前提（先在 app/ 里）:
#   npm ci && node node_modules/vite/bin/vite.js build && node postbuild-offline.js
# 并已把 packaging/app-package.json 与 launcher/Cargo.toml 的 version 改成同一个 <version>。
#
# 依赖: cargo-xwin（交叉编译 launcher，需 rustup 工具链的 cargo）、
#       /tmp/winrc/rc.exe 指向 llvm-rc（嵌入 Windows 资源用，见 launcher/build.rs）、
#       npx wrangler（已登录，可写 kdt-downloads 桶）、gh（kevinx-key）。
set -euo pipefail
VERSION="${1:?usage: publish-win-release.sh <version> \"<notes>\"}"
NOTES="${2:-}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="/tmp/VIA-Offline-KS-${VERSION}-win64.exe"

echo "== 1/5 build win-unpacked =="
bash "$ROOT/build-win-pack.sh" > /tmp/via-win-pack-${VERSION}.log 2>&1 || { tail -20 /tmp/via-win-pack-${VERSION}.log; exit 1; }

echo "== 2/5 build launcher stub (cargo xwin) =="
(
  cd "$ROOT/launcher"
  PATH="$HOME/.cargo/bin:$HOME/.rustup/toolchains/stable-aarch64-apple-darwin/bin:$PATH" \
  RC_PATH="${RC_PATH:-/tmp/winrc/rc.exe}" \
  cargo xwin build --release --target x86_64-pc-windows-msvc --bin via-launcher
  ./target/release/via-pack --dir ../app/out/win-unpacked --out "$OUT" \
    --stub target/x86_64-pc-windows-msvc/release/via-launcher.exe --level 9
)

SHA="$(shasum -a 256 "$OUT" | cut -d' ' -f1)"
SIZE="$(stat -f%z "$OUT")"
echo "== 3/5 packed: $OUT ($SIZE B, sha256 $SHA) =="

echo "== 4/5 upload to R2 (kdt-downloads) =="
EXE_KEY="via-offline/v${VERSION}/VIA-Offline-KS-${VERSION}-win64.exe"
EXE_URL="https://dl.starthock.com/${EXE_KEY}"
cd /tmp
npx --yes wrangler@latest r2 object put "kdt-downloads/${EXE_KEY}" --file "$OUT" \
  --content-type application/octet-stream --remote
cat > "/tmp/via-latest-${VERSION}.json" <<EOF
{
  "version": "${VERSION}",
  "url": "${EXE_URL}",
  "sha256": "${SHA}",
  "size": ${SIZE},
  "notes": "${NOTES}",
  "page": "https://github.com/kevinx-key/via-offline/releases/tag/v${VERSION}"
}
EOF
npx --yes wrangler@latest r2 object put kdt-downloads/via-offline/latest.json \
  --file "/tmp/via-latest-${VERSION}.json" --content-type application/json --remote
curl -s -m 20 https://dl.starthock.com/via-offline/latest.json | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['version']=='${VERSION}' and d['sha256']=='${SHA}', d; print('latest.json ok')"

echo "== 5/5 github release =="
gh release create "v${VERSION}" "$OUT" -R kevinx-key/via-offline -t "v${VERSION}" -n "$NOTES"
mkdir -p /tmp/via-dl && cp -f "$OUT" /tmp/via-dl/
echo "done: https://github.com/kevinx-key/via-offline/releases/download/v${VERSION}/VIA-Offline-KS-${VERSION}-win64.exe"
