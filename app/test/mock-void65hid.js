/**
 * BXG60H WebHID mock —— 用于无真机时跑通「设备连接 → 定义匹配 → 渲染 → 改键」整条链路。
 *
 * 用法：
 *   CDP Page.addScriptToEvaluateOnNewDocument 注入（必须在页面脚本之前执行）
 *   然后正常打开页面，VIA 会自动发现这台虚拟键盘。
 *
 * 实现的 VIA 命令（协议 13）：
 *   0x01 GET_PROTOCOL_VERSION   → 0x000D
 *   0x02 GET_KEYBOARD_VALUE     → 0x03 矩阵状态 / 0x04 固件版本 / 0x06 keycode 版本
 *   0x03 SET_KEYBOARD_VALUE     → 吞掉（记录最后写入）
 *   0x04 DYNAMIC_KEYMAP_GET_KEYCODE → 按 layer/row/col 返回 2 字节
 *   0x11 DYNAMIC_KEYMAP_GET_LAYER_COUNT → 4
 *   0x12 DYNAMIC_KEYMAP_GET_BUFFER  → 批量读 keymap
 *   0x13 DYNAMIC_KEYMAP_SET_BUFFER  → 批量写（模拟持久化）
 */
(function () {
  if (window.__VOID65_MOCK__) return;
  window.__VOID65_MOCK__ = true;

  // ── 错误捕获（mock 调试用）──────────────────────────────────────
  window.__errs = [];
  const _consoleError = console.error.bind(console);
  console.error = function (...args) {
    try {
      window.__errs.push(
        'console.error: ' +
          args
            .map((a) => {
              if (a instanceof Error) return a.message + ' @ ' + (a.stack || '').split('\n')[1];
              if (typeof a === 'object') {
                try { return JSON.stringify(a).slice(0, 300); } catch { return String(a); }
              }
              return String(a);
            })
            .join(' '),
      );
    } catch {}
    return _consoleError(...args);
  };
  window.addEventListener('error', (e) =>
    window.__errs.push('window.error: ' + e.message + ' @ ' + e.filename + ':' + e.lineno),
  );
  window.addEventListener('unhandledrejection', (e) =>
    window.__errs.push('unhandled: ' + String(e.reason && (e.reason.message || e.reason)).slice(0, 300)),
  );

  const VID = 0x51D7;
  const PID = 0x5517;
  const NAME = 'VOID65H';
  const LAYERS = 4;
  const ROWS = 5;
  const COLS = 16;
  const MATRIX_BYTES = Math.ceil(COLS / 8); // 2

  // ── 一份真实的 60% keymap（QMK 标准 keycode）────────────────────
  const KC = {
    TRNS: 0x0001, NO: 0x0000,
    A: 0x0004, B: 0x0005, C: 0x0006, D: 0x0007, E: 0x0008, F: 0x0009,
    G: 0x000a, H: 0x000b, I: 0x000c, J: 0x000d, K: 0x000e, L: 0x000f,
    M: 0x0010, N: 0x0011, O: 0x0012, P: 0x0013, Q: 0x0014, R: 0x0015,
    S: 0x0016, T: 0x0017, U: 0x0018, V: 0x0019, W: 0x001a, X: 0x001b,
    Y: 0x001c, Z: 0x001d,
    N1: 0x001e, N2: 0x001f, N3: 0x0020, N4: 0x0021, N5: 0x0022,
    N6: 0x0023, N7: 0x0024, N8: 0x0025, N9: 0x0026, N0: 0x0027,
    ENT: 0x0028, ESC: 0x0029, BSPC: 0x002a, TAB: 0x002b, SPC: 0x002c,
    MINS: 0x002d, EQL: 0x002e, LBRC: 0x002f, RBRC: 0x0030, BSLS: 0x0031,
    SCLN: 0x0033, QUOT: 0x0034, GRV: 0x0035, COMM: 0x0036, DOT: 0x0037,
    SLSH: 0x0038, CAPS: 0x0039,
    F1: 0x003a, F2: 0x003b, F3: 0x003c, F4: 0x003d, F5: 0x003e, F6: 0x003f,
    F7: 0x0040, F8: 0x0041, F9: 0x0042, F10: 0x0043, F11: 0x0044, F12: 0x0045,
    PSCR: 0x0046, SLCK: 0x0047, PAUS: 0x0048, INS: 0x0049, HOME: 0x004a,
    PGUP: 0x004b, DEL: 0x004c, END: 0x004d, PGDN: 0x004e, RGHT: 0x004f,
    LEFT: 0x0050, DOWN: 0x0051, UP: 0x0052,
    LCTL: 0x00e0, LSFT: 0x00e1, LALT: 0x00e2, LGUI: 0x00e3,
    RCTL: 0x00e4, RSFT: 0x00e5, RALT: 0x00e6, RGUI: 0x00e7,
    MO1: 0x5221, // MO(1) = 0x5000 | 1 的低字节组合，VIA 用 0x52xx
  };

  // 矩阵 (row,col) → keycode，按 BXG60 的 5×14 布局
  // 只填实际存在的键，其余留 NO
  const layer0 = new Map();
  const put = (r, c, kc) => layer0.set(r * COLS + c, kc);

  // row 0
  [KC.GRV, KC.N1, KC.N2, KC.N3, KC.N4, KC.N5, KC.N6, KC.N7, KC.N8, KC.N9, KC.N0,
   KC.MINS, KC.EQL, KC.BSPC].forEach((k, i) => put(0, i, k));
  // row 1
  [KC.TAB, KC.Q, KC.W, KC.E, KC.R, KC.T, KC.Y, KC.U, KC.I, KC.O, KC.P, KC.LBRC,
   KC.RBRC, KC.BSLS].forEach((k, i) => put(1, i, k));
  // row 2（col 12 缺，用 13 收 ENT）
  [KC.CAPS, KC.A, KC.S, KC.D, KC.F, KC.G, KC.H, KC.J, KC.K, KC.L, KC.SCLN, KC.QUOT]
    .forEach((k, i) => put(2, i, k));
  put(2, 13, KC.ENT);
  // row 3（col 1 缺）
  put(3, 0, KC.LSFT);
  [KC.Z, KC.X, KC.C, KC.V, KC.B, KC.N, KC.M, KC.COMM, KC.DOT, KC.SLSH]
    .forEach((k, i) => put(3, i + 2, k));
  put(3, 12, KC.RSFT);
  put(3, 13, KC.MO1);
  // row 4
  [KC.LCTL, KC.LGUI, KC.LALT].forEach((k, i) => put(4, i, k));
  put(4, 6, KC.SPC);
  [KC.RALT, KC.RGUI, KC.RCTL].forEach((k, i) => put(4, i + 9, k));
  put(4, 13, KC.NO);

  // VOID65H 实际键位（65 个），统一填 KC.A 便于看渲染
  const _voidKeys = [
    [0, 0],
    [0, 1],
    [0, 2],
    [0, 3],
    [0, 4],
    [0, 5],
    [0, 6],
    [0, 7],
    [0, 8],
    [0, 9],
    [0, 10],
    [0, 11],
    [0, 12],
    [0, 15],
    [1, 0],
    [1, 1],
    [1, 2],
    [1, 3],
    [1, 4],
    [1, 5],
    [1, 6],
    [1, 7],
    [1, 8],
    [1, 9],
    [1, 10],
    [1, 11],
    [1, 12],
    [1, 13],
    [1, 14],
    [2, 0],
    [2, 1],
    [2, 2],
    [2, 3],
    [2, 4],
    [2, 5],
    [2, 6],
    [2, 7],
    [2, 8],
    [2, 9],
    [2, 10],
    [2, 11],
    [2, 13],
    [2, 14],
    [3, 0],
    [3, 2],
    [3, 3],
    [3, 4],
    [3, 5],
    [3, 6],
    [3, 7],
    [3, 8],
    [3, 9],
    [3, 10],
    [3, 11],
    [3, 12],
    [3, 13],
    [3, 14],
    [4, 0],
    [4, 1],
    [4, 2],
    [4, 6],
    [4, 11],
    [4, 12],
    [4, 13],
    [4, 14],
  ];
  for (const [r, c] of _voidKeys) put(r, c, KC.A);


  // 整块 keymap 缓冲：layer → row → col → 2 字节（小端）
  const keymapBuffer = new Uint8Array(LAYERS * ROWS * COLS * 2);
  for (let l = 0; l < LAYERS; l++) {
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const idx = (l * ROWS * COLS + r * COLS + c) * 2;
        const kc = l === 0 ? (layer0.get(r * COLS + c) || KC.NO) : KC.TRNS;
        // VIA 用大端：shiftTo16Bit([hi, lo]) = (hi << 8) | lo
        keymapBuffer[idx] = (kc >> 8) & 0xff;
        keymapBuffer[idx + 1] = kc & 0xff;
      }
    }
  }

  // 矩阵状态（5 行 × 2 字节）—— 全部未按下
  const matrixState = new Uint8Array(ROWS * MATRIX_BYTES);

  // ── HIDDevice 模拟 ────────────────────────────────────────────────
  const listeners = [];
  let opened = false;
  const writes = [];

  function emit(bytes) {
    const report = new Uint8Array(32);
    for (let i = 0; i < bytes.length && i < 32; i++) report[i] = bytes[i];
    const data = new DataView(report.buffer);
    const evt = {reportId: 0, data};
    // 异步投递，避免在 sendReport 里同步递归
    setTimeout(() => {
      for (const fn of listeners.slice()) {
        try { fn(evt); } catch (e) { console.error('[mock] listener threw', e); }
      }
    }, 0);
  }

  function buildResponse(cmd, payload) {
    // payload 已含 cmd 之后的数据
    return [cmd, ...payload];
  }

  const device = {
    vendorId: VID,
    productId: PID,
    productName: NAME,
    opened: false,
    collections: [
      {usagePage: 0xff60, usage: 0x61, children: [], inputReports: [{reportId: 0, items: []}]},
    ],
    async open() { opened = true; this.opened = true; },
    async close() { opened = false; this.opened = false; },
    addEventListener(type, fn) { if (type === 'inputreport') listeners.push(fn); },
    removeEventListener(type, fn) {
      if (type === 'inputreport') {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      }
    },
    async sendReport(reportId, data) {
      const bytes = Array.from(data);
      const cmd = bytes[0];
      writes.push({cmd, bytes});
      const p = bytes; // 索引 0 是 cmd

      switch (cmd) {
        case 0x01: // GET_PROTOCOL_VERSION
          emit(buildResponse(0x01, [0x00, 0x0d]));
          break;

        case 0x02: { // GET_KEYBOARD_VALUE
          const sub = p[1];
          if (sub === 0x03) { // SWITCH_MATRIX_STATE
            // p[2] = offset(行起始), p[3] = size
            const offset = p[2] || 0;
            const size = p[3] || (ROWS * MATRIX_BYTES);
            const out = [0x02, 0x03, offset, size];
            for (let i = 0; i < size; i++) out.push(matrixState[offset + i] || 0);
            emit(out);
          } else if (sub === 0x04) { // FIRMWARE_VERSION
            emit(buildResponse(0x02, [0x04, 0x00, 0x00, 0x00, 0x09]));
          } else if (sub === 0x06) { // KEYCODES_VERSION
            // QMK_KEYCODES_VERSION_BCD = 0x08，按 4 字节大端返回
            emit(buildResponse(0x02, [0x06, 0x00, 0x00, 0x00, 0x08]));
          } else if (sub === 0x01) { // UPTIME
            emit(buildResponse(0x02, [0x01, 0x00, 0x00, 0x00, 0x64]));
          } else if (sub === 0x02) { // LAYOUT_OPTIONS
            emit(buildResponse(0x02, [0x02, 0x00, 0x00, 0x00, 0x00]));
          } else {
            emit(buildResponse(0x02, [sub, 0x00, 0x00, 0x00, 0x00]));
          }
          break;
        }

        case 0x03: // SET_KEYBOARD_VALUE
          emit(buildResponse(0x03, []));
          break;

        case 0x04: { // GET_KEYCODE  [layer, row, col]
          const layer = p[1], row = p[2], col = p[3];
          const idx = (layer * ROWS * COLS + row * COLS + col) * 2;
          // 响应必须回显 [layer,row,col]，否则 _hidCommand 判 Bad Resp
          emit(buildResponse(0x04, [
            layer, row, col,
            keymapBuffer[idx] || 0,
            keymapBuffer[idx + 1] || 0,
          ]));
          break;
        }

        case 0x11: // GET_LAYER_COUNT
          emit(buildResponse(0x11, [LAYERS]));
          break;

        case 0x12: { // GET_BUFFER  [offsetHi, offsetLo, size]
          const offset = ((p[1] << 8) | p[2]) >>> 0;
          const size = p[3];
          const out = [0x12, p[1], p[2], size];
          for (let i = 0; i < size; i++) {
            out.push(keymapBuffer[offset + i] || 0);
          }
          emit(out);
          break;
        }

        case 0x13: { // SET_BUFFER  [offsetHi, offsetLo, size, ...data]
          const offset = ((p[1] << 8) | p[2]) >>> 0;
          const size = p[3];
          for (let i = 0; i < size; i++) keymapBuffer[offset + i] = p[4 + i] || 0;
          emit(buildResponse(0x13, [p[1], p[2], size]));
          break;
        }

        case 0x05: { // DYNAMIC_KEYMAP_SET_KEYCODE  [layer, row, col, hi, lo]
          const layer = p[1], row = p[2], col = p[3];
          const idx = (layer * ROWS * COLS + row * COLS + col) * 2;
          keymapBuffer[idx] = p[4] || 0;
          keymapBuffer[idx + 1] = p[5] || 0;
          emit(buildResponse(0x05, [layer, row, col, p[4] || 0, p[5] || 0]));
          break;
        }

        // ── 灯效（旧式 backlight/rgblight 通道）──────────────────────
        case 0x07: // BACKLIGHT_CONFIG_SET_VALUE  [value, ...]
          emit(buildResponse(0x07, [p[1] || 0, p[2] || 0]));
          break;

        case 0x08: { // BACKLIGHT_CONFIG_GET_VALUE  [value]
          // 0x80 brightness, 0x81 effect, 0x82 effect speed, 0x83 color hue,
          // 0x84 saturation, 0x85 value。回一个非零合理值。
          const which = p[1];
          let val = 0;
          if (which === 0x80) val = 180;      // brightness
          else if (which === 0x81) val = 1;   // effect 1 = solid color
          else if (which === 0x82) val = 128; // speed
          else if (which === 0x83) val = 0;   // hue
          else if (which === 0x84) val = 255; // saturation
          else if (which === 0x85) val = 255; // value
          emit(buildResponse(0x08, [which, val]));
          break;
        }

        case 0x09: // BACKLIGHT_CONFIG_SAVE
          emit(buildResponse(0x09, [0x00, 0x00]));
          break;

        // ── 宏 ──────────────────────────────────────────────────────
        case 0x0c: // DYNAMIC_KEYMAP_MACRO_GET_COUNT
          emit(buildResponse(0x0c, [0x00, 0x00]));
          break;

        case 0x0d: { // DYNAMIC_KEYMAP_MACRO_GET_BUFFER_SIZE
          const size = 1024;
          emit(buildResponse(0x0d, [(size >> 8) & 0xff, size & 0xff]));
          break;
        }

        case 0x0e: { // DYNAMIC_KEYMAP_MACRO_GET_BUFFER  [offsetHi, offsetLo, size]
          const offset = ((p[1] << 8) | p[2]) >>> 0;
          const size = p[3];
          const out = [0x0e, p[1], p[2], size];
          for (let i = 0; i < size; i++) out.push(0);
          emit(out);
          break;
        }

        case 0x0f: // DYNAMIC_KEYMAP_MACRO_SET_BUFFER
          emit(buildResponse(0x0f, [p[1] || 0, p[2] || 0]));
          break;

        case 0x10: // DYNAMIC_KEYMAP_MACRO_RESET
          emit(buildResponse(0x10, []));
          break;

        case 0x0a: // EEPROM_RESET
          keymapBuffer.fill(0);
          emit(buildResponse(0x0a, []));
          break;

        default:
          // 未知命令：回显命令字，避免前端卡死
          emit(buildResponse(cmd, []));
          break;
      }
    },
  };

  // ── navigator.hid 替换 ────────────────────────────────────────────
  const hid = {
    async getDevices() { return [device]; },
    async requestDevice() { return [device]; },
    addEventListener() {},
    removeEventListener() {},
  };

  try {
    Object.defineProperty(navigator, 'hid', {
      value: hid,
      configurable: true,
      writable: true,
    });
  } catch (e) {
    navigator.hid = hid;
  }

  // 供测试脚本查询
  window.__void65 = {
    device,
    keymapBuffer,
    writes,
    setMatrix(rows) {
      // rows: { "r,c": 1 }
      matrixState.fill(0);
      for (const [key, v] of Object.entries(rows || {})) {
        if (!v) continue;
        const [r, c] = key.split(',').map(Number);
        const byteIdx = r * MATRIX_BYTES + Math.floor(c / 8);
        const bit = c % 8;
        // VIA 字节序：高字节在前（col 8-13 在 byte0）
        const colOffset = 8 * (MATRIX_BYTES - 1 - (byteIdx % MATRIX_BYTES));
        const idx = r * MATRIX_BYTES + Math.floor((c - colOffset) / 8);
        matrixState[r * MATRIX_BYTES + (c >= 8 ? 0 : 1)] |= (1 << (c % 8));
      }
    },
  };

  console.log('[mock] VOID65H WebHID ready  vid=0x' + VID.toString(16) +
              ' pid=0x' + PID.toString(16) +
              ' layers=' + LAYERS + ' matrix=' + ROWS + 'x' + COLS);
})();
