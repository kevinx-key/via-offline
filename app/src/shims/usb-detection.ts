import {hasCollection} from './node-hid';
import {playKeyboardSound} from '../utils/usb-sound';

const VIA_USAGE_PAGE = 0xff60;
const VIA_USAGE = 0x61;

// 只有带 VIA/Vial raw-HID 接口（usage page 0xFF60 / usage 0x61）的设备才当作“键盘”：
// 鼠标、普通 USB 键盘、U 盘、未识别设备都不在这一层，也不会响。
const isViaKeyboard = (device: HIDDevice | undefined) =>
  !!device && hasCollection(device.collections, VIA_USAGE_PAGE, VIA_USAGE);

let lastSoundAt = 0;
let lastSoundKind = '';
function announceIfKeyboard(kind: 'plug' | 'unplug', device?: HIDDevice) {
  if (!isViaKeyboard(device)) {
    return;
  }
  // Windows 一次插拔可能枚举多次、连发几个事件，800ms 内同类只响一次。
  const now = Date.now();
  if (kind === lastSoundKind && now - lastSoundAt < 800) {
    return;
  }
  lastSoundKind = kind;
  lastSoundAt = now;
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
      navigator.hid.addEventListener('connect', usbDetect.onConnect);
      navigator.hid.addEventListener('disconnect', usbDetect.onDisconnect);
    }
  }
  static stopMonitoring() {
    this.shouldMonitor = false;
  }
  private static onConnect = ({device}: HIDConnectionEvent) => {
    console.log('Detected Connection');
    announceIfKeyboard('plug', device);
    if (usbDetect.shouldMonitor) {
      usbDetect._listeners.change.forEach((f) => f(device));
    }
  };
  private static onDisconnect = ({device}: HIDConnectionEvent) => {
    console.log('Detected Disconnection');
    announceIfKeyboard('unplug', device);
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
