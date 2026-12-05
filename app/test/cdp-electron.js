/**
 * 通过 CDP 给 Electron renderer 注入 mock + 截图。
 * Node 22 自带 WebSocket。
 */
const fs = require('fs');
const http = require('http');

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => {
        try { resolve(JSON.parse(d)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

async function main() {
  const targets = await getJson('http://127.0.0.1:9222/json');
  const page = targets.find((t) => t.type === 'page' && t.url.startsWith('http://127.0.0.1'));
  if (!page) throw new Error('no page target');
  console.log('target:', page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const mid = ++id;
      pending.set(mid, {resolve, reject});
      ws.send(JSON.stringify({id: mid, method, params}));
      setTimeout(() => {
        if (pending.has(mid)) { pending.delete(mid); reject(new Error('timeout ' + method)); }
      }, 30000);
    });

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const {resolve, reject} = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    }
  });

  await new Promise((r) => ws.addEventListener('open', r, {once: true}));
  console.log('ws connected');

  // 必须先 enable，否则 addScriptToEvaluateOnNewDocument 不生效
  await send('Page.enable');
  await send('Runtime.enable');
  console.log('Page/Runtime enabled');

  // 注入 mock（新文档前执行）
  const mock = fs.readFileSync('test/mock-bxg60hid.js', 'utf8');
  const inj = await send('Page.addScriptToEvaluateOnNewDocument', {source: mock});
  console.log('inject id:', inj.identifier);

  // 窗口尺寸
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440, height: 900, deviceScaleFactor: 2, mobile: false,
  });

  // 重新加载
  await send('Page.reload', {ignoreCache: true});
  await new Promise((r) => setTimeout(r, 22000));

  // 检查状态
  const state = await send('Runtime.evaluate', {
    expression: `(() => {
      const m = window.__bxg60;
      return JSON.stringify({
        mock: typeof window.__BXG60_MOCK__,
        canvases: document.querySelectorAll('canvas').length,
        errs: (window.__errs || []).length,
        firstErr: (window.__errs || [])[0] || null,
        text: document.body.innerText.slice(0, 200),
        layers: [...document.querySelectorAll('*')].filter(e => ['0','1','2','3'].includes((e.textContent||'').trim()) && e.children.length===0).length
      });
    })()`,
    returnByValue: true,
  });
  console.log('state:', state.result.value);

  // 截图
  const shot = await send('Page.captureScreenshot', {format: 'png'});
  fs.writeFileSync('/tmp/electron-config.png', Buffer.from(shot.data, 'base64'));
  console.log('screenshot: /tmp/electron-config.png', fs.statSync('/tmp/electron-config.png').size, 'bytes');

  // 切到灯光页截图
  await send('Runtime.evaluate', {
    expression: `(() => {
      const el = [...document.querySelectorAll('*')].filter(e => e.children.length===0 && (e.textContent||'').trim()==='灯光');
      if (el.length) el[0].click();
    })()`,
  });
  await new Promise((r) => setTimeout(r, 4000));
  const shot2 = await send('Page.captureScreenshot', {format: 'png'});
  fs.writeFileSync('/tmp/electron-lighting.png', Buffer.from(shot2.data, 'base64'));
  console.log('screenshot2: /tmp/electron-lighting.png', fs.statSync('/tmp/electron-lighting.png').size, 'bytes');

  ws.close();
}

main().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
