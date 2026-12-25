/**
 * 验证 USB 插拔提示音（任意 HID 设备）：
 *
 *  1) 抓 navigator.hid 的 connect/disconnect 回调 + 统计 createOscillator 的频率/波形
 *  2) 触发：HID 设备插入/拔出 → 有声；同设备 500ms 内重复事件 → 只响一次
 *  3) 模拟 1 秒一次、连续 1000 次插拔（Date.now 换成虚拟时钟）→ 统计是否 0 漏 0 误
 *  4) 设置页开关：关掉后不响，再开恢复
 *
 * 用法：先启动 `VIA_DIST=... electron electron/main.js --remote-debugging-port=9333`
 */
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

const INSTRUMENT = `
(() => {
  window.__tones = [];
  const AC = window.AudioContext || window.webkitAudioContext;
  if (AC && !AC.prototype.__kstarPatched) {
    const orig = AC.prototype.createOscillator;
    AC.prototype.createOscillator = function() {
      const osc = orig.call(this);
      const sv = osc.frequency.setValueAtTime.bind(osc.frequency);
      osc.frequency.setValueAtTime = (v, t) => {
        try { window.__tones.push([Math.round(v), osc.type]); } catch (e) {}
        return sv(v, t);
      };
      return osc;
    };
    AC.prototype.__kstarPatched = true;
  }
  window.__hidHandlers = {connect: [], disconnect: []};
  if (navigator.hid) {
    const add = navigator.hid.addEventListener.bind(navigator.hid);
    navigator.hid.addEventListener = function(type, cb, opts) {
      if (type === 'connect' || type === 'disconnect') window.__hidHandlers[type].push(cb);
      return add(type, cb, opts);
    };
  }
  window.__fireHid = (evt, dev) => {
    window.__tones = [];
    const hs = (window.__hidHandlers || {})[evt] || [];
    hs.forEach((h) => h({device: dev}));
    return hs.length;
  };
  window.__fireHidRaw = (evt, dev) => {
    const hs = (window.__hidHandlers || {})[evt] || [];
    hs.forEach((h) => h({device: dev}));
  };
})();
`;

async function main() {
  const targets = await getJson('http://127.0.0.1:9333/json');
  const page = targets.find((t) => t.type === 'page' && t.url.startsWith('http://127.0.0.1'));
  if (!page) throw new Error('no page target');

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
      }, 120000);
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

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', {source: INSTRUMENT});
  await send('Page.reload', {ignoreCache: true});
  await new Promise((r) => setTimeout(r, 12000));

  console.log('handlers:', await evalJs(`JSON.stringify({
    connect: (window.__hidHandlers||{}).connect?.length,
    disconnect: (window.__hidHandlers||{}).disconnect?.length,
  })`));

  console.log('reset toggle:', await evalJs(`(() => {
    try {
      const store = JSON.parse(localStorage.getItem('via-app-store') || '{}');
      if (store.settings) delete store.settings.usbDeviceSounds;
      localStorage.setItem('via-app-store', JSON.stringify(store));
    } catch (e) {}
    return 'ok';
  })()`));

  const kb = `{collections:[{usagePage:0xff60,usage:0x61,children:[]}],vendorId:0x4247,productId:0x6048,productName:'BXG60H'}`;
  const mouse = `{collections:[{usagePage:1,usage:2,children:[]}],vendorId:0x046d,productId:0xc52b,productName:'M185'}`;
  const plainKb = `{collections:[{usagePage:1,usage:6,children:[]}],vendorId:0x046d,productId:0xc31c,productName:'Keyboard'}`;

  const step = async (label, js) => {
    const res = await evalJs(js);
    console.log(`\n## ${label}\n  ${res}`);
  };

  await step('1 HID 键盘插入 → 期望 3 个 sine 上行', `(() => {
    const n = window.__fireHid('connect', ${kb});
    return JSON.stringify({handlers: n, tones: window.__tones});
  })()`);
  await step('2 同设备立刻再 connect（应被 500ms 去抖挡住）', `(() => {
    window.__fireHid('connect', ${kb});
    return JSON.stringify(window.__tones);
  })()`);
  await step('3 键盘拔出 → 期望 1 个 sawtooth 下滑（300Hz 起）', `(() => {
    window.__fireHid('disconnect', ${kb});
    return JSON.stringify(window.__tones);
  })()`);
  await new Promise((r) => setTimeout(r, 600));
  await step('4 普通 HID 键盘插入（任意 HID 都响）', `(() => {
    window.__fireHid('connect', ${plainKb});
    return JSON.stringify(window.__tones);
  })()`);
  await step('5 鼠标插入（也应响）', `(() => {
    window.__fireHid('connect', ${mouse});
    return JSON.stringify(window.__tones);
  })()`);

  await step('6 虚拟时钟：1000 轮、每轮 1s（t 插 → t+1000ms 拔）', `(() => {
    const realNow = Date.now;
    let vt = realNow();
    Date.now = () => vt;
    window.__tones = [];
    for (let i = 0; i < 1000; i++) {
      vt += 1000;
      window.__fireHidRaw('connect', ${kb});
      vt += 1000;
      window.__fireHidRaw('disconnect', ${kb});
    }
    Date.now = realNow;
    const t = window.__tones;
    const plugs = t.filter(x => x[1] === 'sine').length;
    const unplugs = t.filter(x => x[1] === 'sawtooth').length;
    window.__tones = [];
    return JSON.stringify({totalTones: t.length, plugTones: plugs, unplugTones: unplugs,
      expect: {plugTones: 3000, unplugTones: 1000}});
  })()`);

  await step('7 虚拟时钟：同条件但每个事件连发 2 次（多接口重复）', `(() => {
    const realNow = Date.now;
    let vt = realNow() + 3000000;
    Date.now = () => vt;
    window.__tones = [];
    for (let i = 0; i < 1000; i++) {
      vt += 1000;
      window.__fireHidRaw('connect', ${kb});
      window.__fireHidRaw('connect', ${kb});
      vt += 1000;
      window.__fireHidRaw('disconnect', ${kb});
      window.__fireHidRaw('disconnect', ${kb});
    }
    Date.now = realNow;
    const t = window.__tones;
    const plugs = t.filter(x => x[1] === 'sine').length;
    const unplugs = t.filter(x => x[1] === 'sawtooth').length;
    window.__tones = [];
    return JSON.stringify({plugTones: plugs, unplugTones: unplugs, expect: {plugTones: 3000, unplugTones: 1000}});
  })()`);

  // ---- 设置页开关 ----
  console.log('\n## 8 打开设置页，找 USB 提示音开关');
  console.log(await evalJs(`(() => {
    history.pushState({}, '', '/settings');
    window.dispatchEvent(new PopStateEvent('popstate'));
    return 'pushed /settings';
  })()`));
  await new Promise((r) => setTimeout(r, 1500));
  console.log('page text hits:', await evalJs(`(() => {
    const m = document.body.innerText.match(/.{0,12}USB.{0,40}/g);
    return JSON.stringify(m || []);
  })()`));

  const clickToggle = `(() => {
    const cbs = [...document.querySelectorAll('input[type=checkbox]')];
    const isUsb = (c) => {
      let el = c;
      for (let k = 0; k < 8 && el; k++) {
        el = el.parentElement;
        const t = (el && el.textContent ? el.textContent : '').trim();
        if (t.length < 90 && /USB Device Sounds|USB 设备插拔/.test(t)) return true;
        if (t.length >= 90) return false;
      }
      return false;
    };
    const cb = cbs.find(isUsb);
    if (!cb) return 'USB checkbox not found';
    const before = cb.checked;
    cb.click();
    return JSON.stringify({before, after: cb.checked});
  })()`;

  console.log('toggle #1:', await evalJs(clickToggle));
  await new Promise((r) => setTimeout(r, 400));
  await step('9 关掉开关后 connect：期望无声', `(() => {
    window.__fireHid('connect', {collections:[], vendorId: 0x2222, productId: 0x3333});
    return JSON.stringify({tones: window.__tones});
  })()`);
  console.log('toggle #2:', await evalJs(clickToggle));
  await new Promise((r) => setTimeout(r, 400));
  await step('10 重新打开开关后 connect：期望有声', `(() => {
    window.__fireHid('connect', {collections:[], vendorId: 0x2222, productId: 0x3333});
    return JSON.stringify(window.__tones);
  })()`);

  ws.close();
}

main().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
