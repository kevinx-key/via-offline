#!/usr/bin/env node
/**
 * 注入 K-STAR 自有键盘定义到 via-keyboards 生成的 definitions 目录。
 *
 * 为什么需要这个脚本：
 *   `npm run build` 的第一步是 `build:kbs`，它用 npm 包 `via-keyboards`
 *   把全世界的键盘定义重新生成到 public/definitions，**会覆盖本地改动**。
 *   所以自有键盘不能直接改 public/definitions，必须在这里构建后注入。
 *
 * 数据来源：static-definitions/*.json（已提交进仓库，不受 .gitignore 影响）
 *
 * 由 package.json 的 build 脚本在 build:kbs 之后、vite build 之前调用。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'static-definitions');
const DEF_DIR = path.join(ROOT, 'public', 'definitions');

function log(msg) {
  console.log(`[inject-kstar] ${msg}`);
}

if (!fs.existsSync(SRC_DIR)) {
  log('static-definitions 不存在，跳过');
  process.exit(0);
}

if (!fs.existsSync(DEF_DIR)) {
  log('public/definitions 不存在（build:kbs 未跑？），跳过');
  process.exit(0);
}

const files = fs.readdirSync(SRC_DIR).filter((f) => f.endsWith('.json'));
if (!files.length) {
  log('static-definitions 里没有 json，跳过');
  process.exit(0);
}

const injectedVps = [];
const injectedNames = [];
const injectedByVersion = {v2: [], v3: []};

for (const f of files) {
  const full = path.join(SRC_DIR, f);
  let def;
  try {
    def = JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (e) {
    log(`跳过 ${f}：JSON 解析失败 ${e.message}`);
    continue;
  }

  const vp = def.vendorProductId;
  const name = def.name;
  if (typeof vp !== 'number' || !name) {
    log(`跳过 ${f}：缺 vendorProductId 或 name`);
    continue;
  }

  // via-keyboards 把 v2 定义放在 v2/，v3 在 v3/。
  // 判断依据与 definition-import.ts 的 looksLikeV3 一致：
  // 含 menus / keycodes / firmwareVersion 任一即为 v3。
  const isV3 =
    'menus' in def || 'keycodes' in def || 'firmwareVersion' in def;
  const version = isV3 ? 'v3' : 'v2';

  const outDir = path.join(DEF_DIR, version);
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `${vp}.json`);
  fs.writeFileSync(outPath, JSON.stringify(def, null, 1));
  log(`已写入 ${version}/${vp}.json (${name})`);

  injectedVps.push(vp);
  injectedNames.push(name);
  injectedByVersion[version].push(vp);
}

// ── 合并 supported_kbs.json 的 vendorProductIds ──
const kbsPath = path.join(DEF_DIR, 'supported_kbs.json');
if (fs.existsSync(kbsPath)) {
  try {
    const kbs = JSON.parse(fs.readFileSync(kbsPath, 'utf8'));
    kbs.vendorProductIds = kbs.vendorProductIds || {};
    for (const version of ['v2', 'v3']) {
      const list = injectedByVersion[version];
      if (!list.length) continue;
      const set = new Set(kbs.vendorProductIds[version] || []);
      const before = set.size;
      list.forEach((vp) => set.add(vp));
      kbs.vendorProductIds[version] = Array.from(set).sort((a, b) => a - b);
      log(
        `supported_kbs ${version}: ${before} → ${kbs.vendorProductIds[version].length}`,
      );
    }
    fs.writeFileSync(kbsPath, JSON.stringify(kbs, null, 2));
  } catch (e) {
    log(`supported_kbs.json 更新失败：${e.message}`);
  }
}

// ── 合并 keyboard_names.json（搜索用名字列表）──
const namesPath = path.join(DEF_DIR, 'keyboard_names.json');
if (fs.existsSync(namesPath)) {
  try {
    const names = JSON.parse(fs.readFileSync(namesPath, 'utf8'));
    if (Array.isArray(names)) {
      const set = new Set(names);
      injectedNames.forEach((n) => set.add(n));
      const sorted = Array.from(set).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
      fs.writeFileSync(namesPath, JSON.stringify(sorted, null, 1));
      log(`keyboard_names: ${names.length} → ${sorted.length}`);
    }
  } catch (e) {
    log(`keyboard_names.json 更新失败：${e.message}`);
  }
}

log(`完成，注入 ${injectedVps.length} 个自有键盘定义`);

// ── 更新 definitions/hash.json ──
// vite.config.ts 会把这个值注入 index.html 的 data-hash，
// device-store.ts 靠它决定是否重新拉取定义索引。不更新就会一直用旧缓存，
// 改了定义前端却看不到（灯效页消失就是这么来的）。
const crypto = require('crypto');

function computeDefinitionHash(root) {
  const files = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith('.json') && entry.name !== 'hash.json') files.push(p);
    }
  })(root);
  files.sort();
  const h = crypto.createHash('sha256');
  for (const f of files) {
    h.update(path.relative(root, f));
    h.update(fs.readFileSync(f));
  }
  return h.digest('hex');
}

try {
  const hashPath = path.join(DEF_DIR, 'hash.json');
  const oldHash = fs.existsSync(hashPath)
    ? JSON.parse(fs.readFileSync(hashPath, 'utf8'))
    : null;
  const newHash = computeDefinitionHash(DEF_DIR);
  if (oldHash !== newHash) {
    fs.writeFileSync(hashPath, JSON.stringify(newHash));
    log(`hash.json 已更新 ${String(oldHash).slice(0, 8)}… → ${newHash.slice(0, 8)}…`);
  } else {
    log(`hash.json 未变化 (${newHash.slice(0, 8)}…)`);
  }
} catch (e) {
  log(`hash.json 更新失败：${e.message}`);
}
