#!/bin/bash
# 打 Windows 免安装包（win-unpacked），不需要 wine。
# 前置：app/dist 已是最新构建（含当前所有修复）。
set -e
cd "$HOME/Projects/via-offline/app"
ts() { date "+%H:%M:%S"; }

echo "[$(ts)] === 0. 校验 dist 是新的 ==="
[ -d dist ] || { echo "❌ dist 不存在，先 npm run build"; exit 1; }
du -sh dist
echo "  主 bundle: $(ls dist/assets/index-*.js | xargs -n1 basename)"
echo "  BXG60H 定义: $(python3 -c "
import json;d=json.load(open('dist/definitions/v2/1111973960.json'))
print('keys=%d lighting=%s' % (len(d['layouts']['keys']), d.get('lighting')))
")"

echo "[$(ts)] === 1. 备份 web 用的 package.json ==="
[ -f package.json.web.bak ] || cp -f package.json package.json.web.bak
cp -f package.json.web.bak package.json

echo "[$(ts)] === 2. 组装 electron shell ==="
cp electron/main.js electron/preload.js electron/global-capture.js \
   electron/updater.js electron/update-core.js \
   electron/hid-picker.html electron/hid-picker-preload.js electron/keyhook.bin .
echo "  keyhook.bin: $(ls -l electron/keyhook.bin | awk '{print $5}') 字节  sha256=$(shasum -a 256 electron/keyhook.bin | cut -c1-16)"
cp -f ../packaging/icon.ico .
cp -f ../packaging/icon.png .
cp -f ../NOTICE.md NOTICE.txt 2>/dev/null || true
cp -f package.json package.json.renderer
cp -f ../packaging/app-package.json package.json
echo "  打包用 package.json: $(python3 -c "import json;d=json.load(open('package.json'));print(d['name'],d['version'],'main='+d['main'])")"

echo "[$(ts)] === 3. 装 electron + builder（镜像）==="
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
npm i -D --no-save electron@33.4.11 electron-builder@25 2>&1 | tail -3

echo "[$(ts)] === 4. 打 win-unpacked（x64，不需要 wine）==="
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --win dir --x64 \
  --config ../packaging/builder.yml 2>&1 | tail -30

echo "[$(ts)] === 5. 还原 web package.json ==="
cp -f package.json.web.bak package.json

echo "[$(ts)] === 6. 结果 ==="
ls -la out/win-unpacked/ 2>/dev/null | head -8
echo
echo "主程序:"
ls -la out/win-unpacked/*.exe 2>/dev/null
echo "app.asar:"
ls -la out/win-unpacked/resources/app.asar 2>/dev/null
