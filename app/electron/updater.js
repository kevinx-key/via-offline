// Software updater for the Windows single-file build (VIA-Offline-KS-*.exe).
//
// Flow: fetch latest.json from Cloudflare R2 -> compare with app version ->
// ask the user -> download new exe -> verify sha256 -> replace the outer
// launcher exe (the file the user double-clicks, which is NOT the running
// process: the launcher extracted the app to runtime\<key>\ and exited) ->
// start it again and quit this instance.
//
// Network access happens here in the main process with Node's https module;
// the renderer's session stays locked down to 127.0.0.1.
'use strict';

const {app, dialog} = require('electron');
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {spawn} = require('child_process');
const core = require('./update-core');

const DEFAULT_MANIFEST_URL =
  'https://dl.starthock.com/via-offline/latest.json';
const CHECK_TIMEOUT_MS = 15000;

function manifestUrl() {
  return process.env.VIA_UPDATE_URL || DEFAULT_MANIFEST_URL;
}

function statePath() {
  return path.join(app.getPath('userData'), 'update-state.json');
}

function readState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath(), 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeState(patch) {
  try {
    const next = {...readState(), ...patch};
    fs.mkdirSync(path.dirname(statePath()), {recursive: true});
    fs.writeFileSync(statePath(), JSON.stringify(next, null, 2));
  } catch (e) {
    console.warn('update: could not write state:', e.message);
  }
}

function skippedVersion() {
  return String(readState().skippedVersion || '');
}

function requestStream(url, timeoutMs, redirectsLeft, onResponse, onError) {
  let settled = false;
  const fail = (err) => {
    if (settled) return;
    settled = true;
    onError(err);
  };
  let parsed;
  try {
    parsed = new URL(url);
  } catch (e) {
    return fail(new Error('bad url'));
  }
  const mod = parsed.protocol === 'https:' ? https : http;
  const req = mod.get(
    parsed,
    {timeout: timeoutMs, headers: {'User-Agent': 'VIA-Offline-KS-Updater'}},
    (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) return fail(new Error('too many redirects'));
        const next = new URL(res.headers.location, url).toString();
        return requestStream(next, timeoutMs, redirectsLeft - 1, onResponse, onError);
      }
      if (status !== 200) {
        res.resume();
        return fail(new Error(`HTTP ${status}`));
      }
      settled = true;
      onResponse(res);
    },
  );
  req.on('timeout', () => req.destroy(new Error('请求超时')));
  req.on('error', fail);
}

function httpGetBuffer(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    requestStream(
      url,
      timeoutMs,
      4,
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      },
      reject,
    );
  });
}

async function checkForUpdate() {
  const current = app.getVersion();
  try {
    const buf = await httpGetBuffer(manifestUrl(), CHECK_TIMEOUT_MS);
    const latest = core.normalizeManifest(JSON.parse(buf.toString('utf8')));
    return {
      ok: true,
      current,
      latest,
      available: core.isNewer(latest.version, current),
    };
  } catch (e) {
    return {
      ok: false,
      current,
      available: false,
      error: e && e.message ? e.message : String(e),
    };
  }
}

function fileSha256(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function download(url, dest, onProgress) {
  return new Promise((resolve, reject) => {
    requestStream(
      url,
      60000,
      4,
      (res) => {
        const total = Number(res.headers['content-length']) || 0;
        const out = fs.createWriteStream(dest);
        let received = 0;
        let failed = false;
        res.on('data', (chunk) => {
          received += chunk.length;
          onProgress(received, total);
        });
        res.on('error', (err) => {
          failed = true;
          out.destroy(err);
          reject(err);
        });
        out.on('error', (err) => {
          failed = true;
          res.destroy();
          reject(err);
        });
        out.on('finish', () => {
          if (!failed) resolve({size: received});
        });
        res.pipe(out);
      },
      reject,
    );
  });
}

function launcherExePath() {
  const fromEnv = process.env.VIA_LAUNCHER_EXE || '';
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  return '';
}

let installInProgress = false;

function makeProgress(win) {
  let last = 0;
  return (event) => {
    const now = Date.now();
    const isEdge = !event || event.phase !== 'downloading' || event.received === event.total;
    if (!isEdge && now - last < 150) return;
    last = now;
    if (!win || win.isDestroyed()) return;
    try {
      if (event.phase === 'downloading' && event.total > 0) {
        win.setProgressBar(Math.min(1, event.received / event.total));
      } else if (event.phase === 'done' || event.phase === 'error') {
        win.setProgressBar(-1);
      }
    } catch {
      // progress bar is cosmetic
    }
    win.webContents.send('update:progress', event);
  };
}

async function installUpdate(win, latest, progress) {
  if (installInProgress) {
    throw new Error('更新正在进行中');
  }
  installInProgress = true;
  try {
    const target = launcherExePath();
    if (!target) {
      throw new Error(
        '找不到主程序文件（自动更新仅支持通过单文件绿色版启动的 Windows 程序）。',
      );
    }
    const dir = path.join(app.getPath('userData'), 'update');
    fs.mkdirSync(dir, {recursive: true});
    const baseName =
      path.basename(new URL(latest.url).pathname) ||
      `VIA-Offline-KS-${latest.version}-win64.exe`;
    const partPath = path.join(dir, `${baseName}.part`);
    const finalPath = path.join(dir, baseName);
    try {
      fs.unlinkSync(partPath);
    } catch {
      // no leftover
    }

    await download(latest.url, partPath, (received, total) => {
      progress({phase: 'downloading', received, total});
    });

    progress({phase: 'verifying'});
    const hash = await fileSha256(partPath);
    if (hash.toLowerCase() !== latest.sha256) {
      try {
        fs.unlinkSync(partPath);
      } catch {
        // ignore
      }
      throw new Error('安装包校验失败（sha256 不匹配），已放弃本次更新。');
    }
    try {
      fs.unlinkSync(finalPath);
    } catch {
      // nothing to remove
    }
    fs.renameSync(partPath, finalPath);

    // 替换外层单文件 exe。它不是当前运行的进程，可以当场替换；失败则回滚保留旧版。
    const backup = `${target}.old`;
    try {
      fs.unlinkSync(backup);
    } catch {
      // no previous backup
    }
    fs.renameSync(target, backup);
    try {
      fs.copyFileSync(finalPath, target);
    } catch (e) {
      try {
        fs.renameSync(backup, target);
      } catch {
        // rollback best effort
      }
      throw new Error(`替换程序文件失败：${e.message}`);
    }
    try {
      fs.unlinkSync(backup);
    } catch {
      // leftover .old is harmless
    }
    try {
      fs.unlinkSync(finalPath);
    } catch {
      // ignore
    }

    progress({phase: 'restarting'});
    const child = spawn(target, [], {
      detached: true,
      stdio: 'ignore',
      cwd: path.dirname(target),
    });
    child.on('error', (err) => {
      console.error('update: could not start the new version:', err.message);
    });
    child.unref();
    setTimeout(() => app.quit(), 400);
    return {ok: true};
  } catch (e) {
    progress({phase: 'error', error: e && e.message ? e.message : String(e)});
    throw e;
  } finally {
    installInProgress = false;
  }
}

/** 弹窗询问用户怎么处理新版本。返回 'update' | 'later' | 'skip'。 */
async function askUpdate(win, check) {
  const parent = win && !win.isDestroyed() ? win : undefined;
  const detailLines = [
    `当前版本：v${check.current}`,
    `最新版本：v${check.latest.version}`,
  ];
  if (check.latest.notes) detailLines.push('', check.latest.notes);
  const res = await dialog.showMessageBox(parent, {
    type: 'info',
    title: '发现新版本',
    message: `发现新版本 v${check.latest.version}`,
    detail: detailLines.join('\n'),
    buttons: ['立即更新', '稍后', '跳过此版本'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (res.response === 0) return 'update';
  if (res.response === 2) return 'skip';
  return 'later';
}

/** 启动时的静默检查：有新版且没被跳过才弹窗询问。 */
async function runAutoCheck(win) {
  const check = await checkForUpdate();
  if (!check.ok || !check.available) {
    return {...check, action: null, silent: true};
  }
  if (skippedVersion() === check.latest.version) {
    return {...check, action: null, skipped: true};
  }
  const action = await askUpdate(win, check);
  if (action === 'skip') writeState({skippedVersion: check.latest.version});
  let install = null;
  if (action === 'update') {
    try {
      install = await installUpdate(win, check.latest, makeProgress(win));
    } catch (e) {
      install = {ok: false, error: e.message};
      if (win && !win.isDestroyed()) {
        dialog.showMessageBox(win, {
          type: 'error',
          title: '更新失败',
          message: '更新失败',
          detail: e.message,
          buttons: ['好'],
        });
      }
    }
  }
  return {...check, action, install};
}

function setupUpdateIpc(ipcMain) {
  // 手动「检查更新」按钮：有新版就弹窗询问（即使之前跳过了该版本也照问）。
  ipcMain.handle('update:check-interactive', async (event) => {
    const win =
      require('electron').BrowserWindow.fromWebContents(event.sender) || null;
    const check = await checkForUpdate();
    if (!check.ok || !check.available) return {...check, action: null};
    const action = await askUpdate(win, check);
    if (action === 'skip') writeState({skippedVersion: check.latest.version});
    let install = null;
    if (action === 'update') {
      try {
        install = await installUpdate(win, check.latest, makeProgress(win));
      } catch (e) {
        install = {ok: false, error: e.message};
        if (win && !win.isDestroyed()) {
          dialog.showMessageBox(win, {
            type: 'error',
            title: '更新失败',
            message: '更新失败',
            detail: e.message,
            buttons: ['好'],
          });
        }
      }
    }
    return {...check, action, install};
  });

  // 静默检查（启动时）：只在有新版且没被跳过时弹窗。
  ipcMain.handle('update:auto-check', async (event) => {
    const win =
      require('electron').BrowserWindow.fromWebContents(event.sender) || null;
    return runAutoCheck(win);
  });

  ipcMain.handle('update:state', () => ({
    skippedVersion: skippedVersion(),
    launcherPath: launcherExePath(),
    appVersion: app.getVersion(),
  }));
}

module.exports = {
  checkForUpdate,
  runAutoCheck,
  installUpdate,
  askUpdate,
  setupUpdateIpc,
  manifestUrl,
  launcherExePath,
};
