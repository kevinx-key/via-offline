import {playKeyboardSound, isUsbSoundEnabled} from '../utils/usb-sound';

// 任何 HID 设备插拔都响（不做 VIA/Vial 识别）。WebHID 只会报告 HID 设备：
// 鼠标、普通键盘、手柄都会走到这里；U 盘、网卡、未识别 USB 设备不会出现。
const DEDUPE_MS = 800;
const lastAnnouncedAt = new Map<string, number>();

function announceHid(kind: 'plug' | 'unplug', device?: HIDDevice) {
  if (!isUsbSoundEnabled()) {
    return;
  }
  // 同一设备（vid:pid）+ 同一方向，800ms 内只响一次：复合设备/多接口会在几毫秒
  // 内连发多条 connect/disconnect；两个不同设备各自照响。
  const key = `${kind}:${device?.vendorId ?? '?'}:${device?.productId ?? '?'}`;
  const now = Date.now();
  const last = lastAnnouncedAt.get(key);
  if (last !== undefined && now - last < DEDUPE_MS) {
    return;
  }
  lastAnnouncedAt.set(key, now);
  if (lastAnnouncedAt.size > 64) {
    for (const [k, t] of lastAnnouncedAt) {
      if (now - t > 60000) {
        lastAnnouncedAt.delete(k);
      }
    }
  }
  playKeyboardSound(kind);
}

type USBMonitorEvent = 'remove' | 'change';
export class usbDetect {
  static _listeners: {change: Function[]; remove: Function[]} = {
    change: [],
    remove: [],
  };
  static shouldMonitor = false;
  static hasMonitored = false;
  static startMonitoring() {
    this.shouldMonitor = true;
    if (!this.hasMonitored && navigator.hid) {
      this.hasMonitored = true;
      navigator.hid.addEventListener('connect', usbDetect.onConnect);
      navigator.hid.addEventListener('disconnect', usbDetect.onDisconnect);
    }
  }
  static stopMonitoring() {
    this.shouldMonitor = false;
  }
  private static onConnect = ({device}: HIDConnectionEvent) => {
    console.log('Detected Connection');
    announceHid('plug', device);
    if (usbDetect.shouldMonitor) {
      usbDetect._listeners.change.forEach((f) => f(device));
    }
  };
  private static onDisconnect = ({device}: HIDConnectionEvent) => {
    console.log('Detected Disconnection');
    announceHid('unplug', device);
    if (usbDetect.shouldMonitor) {
      usbDetect._listeners.change.forEach((f) => f(device));
      usbDetect._listeners.remove.forEach((f) => f(device));
    }
  };
  static on(eventName: USBMonitorEvent, cb: () => void) {
    this._listeners[eventName] = [...this._listeners[eventName], cb];
  }
  static off(eventName: USBMonitorEvent, cb: () => void) {
    this._listeners[eventName] = this._listeners[eventName].filter(
      (f) => f !== cb,
    );
  }
}
