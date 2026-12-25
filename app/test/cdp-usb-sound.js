/**
 * 验证 USB 插拔提示音：在真实 Electron renderer 里
 *  1) 把 navigator.hid 的 connect/disconnect 回调抓下来，
 *  2) 统计 AudioContext.createOscillator 的频率，
 *  3) 手工触发“键盘插入 / 键盘拔出 / 非键盘插入 / 重复事件”，看是否只对键盘响。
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
        try { window.__tones.push(Math.round(v)); } catch (e) {}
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

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', {expression, returnByValue: true});
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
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
    hasHid: typeof navigator.hid,
  })`));

  const step = async (label, js) => {
    const res = await evalJs(js);
    const tones = await evalJs(`JSON.stringify(window.__tones)`);
    console.log(`\n## ${label}`);
    if (res !== undefined) console.log('  result:', res);
    console.log('  tones:', tones);
  };

  const kb = `{collections:[{usagePage:0xff60,usage:0x61,children:[]}],vendorId:0x4247,productId:0x6048,productName:'BGX60H'}`;
  const kb2 = `{collections:[{usagePage:0xff60,usage:0x61,children:[]}],vendorId:0x4351,productId:0x0081,productName:'CC01'}`;
  const mouse = `{collections:[{usagePage:1,usage:2,children:[]}],vendorId:0x046d,productId:0xc52b,productName:'M185'}`;
  const usbStick = `{collections:[],vendorId:0x0781,productId:0x5567,productName:'SanDisk'}`;
  const plainKb = `{collections:[{usagePage:1,usage:6,children:[]}],vendorId:0x046d,productId:0xc31c,productName:'Keyboard'}`;

  const fire = (evt, dev) => `(() => {
    window.__tones = [];
    const hs = (window.__hidHandlers||{})['${evt}'] || [];
    hs.forEach((h) => h({device: ${dev}}));
    return hs.length;
  })()`;

  await step('1 键盘插入 (VIA raw HID)', fire('connect', kb));
  await step('2 立刻重复 connect（800ms 去抖）', fire('connect', kb));
  await new Promise((r) => setTimeout(r, 900));
  await step('3 键盘拔出 (disconnect)', fire('disconnect', kb));
  await new Promise((r) => setTimeout(r, 900));
  await step('4 非 VIA 键盘插入（普通键盘 不响）', fire('connect', plainKb));
  await step('5 鼠标插入（不响）', fire('connect', mouse));
  await step('6 U 盘/无 HID 集合（不响）', fire('connect', usbStick));
  await new Promise((r) => setTimeout(r, 900));
  await step('7 另一把 VIA 键盘插入', fire('connect', kb2));

  ws.close();
}

main().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
