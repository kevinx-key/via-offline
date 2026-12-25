/**
 * USB 设备插拔提示音（任意 HID 设备）。
 *
 * 用 WebAudio 现场合成，不引音频文件：离线包里不用多带资源，也不会因解码/加载
 * 失败而没声。两种声音的音色刻意做得完全不同，长时间反复插拔也能一耳分清：
 *
 *   插入 plug  —— 明亮、高音、短促的三连“叮”（正弦，D6 → G6 → B6 上行）
 *   拔出 unplug —— 低沉、粗糙、下滑的一声“呜”（锯齿波过低通，300 Hz → 110 Hz）
 *
 * 是否启用由设置里的 usbDeviceSounds 控制（见 settingsSlice / 设置面板）。
 */
let ctx: AudioContext | undefined;
let enabled: boolean | null = null;

function loadEnabled(): boolean {
  if (enabled === null) {
    try {
      const raw = window.localStorage.getItem('via-app-store');
      const settings = raw ? JSON.parse(raw)?.settings : null;
      enabled =
        typeof settings?.usbDeviceSounds === 'boolean'
          ? settings.usbDeviceSounds
          : true;
    } catch {
      enabled = true;
    }
  }
  return !!enabled;
}

export function isUsbSoundEnabled(): boolean {
  return loadEnabled();
}

export function setUsbSoundEnabled(value: boolean) {
  enabled = !!value;
}

function getCtx(): AudioContext | undefined {
  if (typeof window === 'undefined') {
    return undefined;
  }
  try {
    if (!ctx) {
      const AC: typeof AudioContext | undefined =
        (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AC) {
        return undefined;
      }
      ctx = new AC();
    }
    if (ctx.state === 'suspended') {
      // Electron 已加 autoplay-policy=no-user-gesture-required；这里再兜一层，
      // 万一被挂起就尝试恢复（不阻塞调用）。
      ctx.resume().catch(() => undefined);
    }
    return ctx;
  } catch (e) {
    return undefined;
  }
}

type BlipOptions = {
  freq: number;
  freqEnd?: number;
  type: OscillatorType;
  start: number;
  dur: number;
  peak: number;
  /** 低通截止频率（unplug 用，把锯齿波磨圆一点，声音更“闷”） */
  lowpass?: number;
};

function blip(audio: AudioContext, o: BlipOptions) {
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = o.type;
  osc.frequency.setValueAtTime(o.freq, o.start);
  if (o.freqEnd !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(o.freqEnd, o.start + o.dur);
  }
  gain.gain.setValueAtTime(0.0001, o.start);
  gain.gain.linearRampToValueAtTime(o.peak, o.start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, o.start + o.dur);
  osc.connect(gain);
  if (o.lowpass) {
    const filter = audio.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = o.lowpass;
    gain.connect(filter);
    filter.connect(audio.destination);
  } else {
    gain.connect(audio.destination);
  }
  osc.start(o.start);
  osc.stop(o.start + o.dur + 0.03);
}

export type UsbSoundKind = 'plug' | 'unplug';

/** 播放“HID 设备插入”或“HID 设备拔出”提示音。 */
export function playKeyboardSound(kind: UsbSoundKind) {
  const audio = getCtx();
  if (!audio) {
    return;
  }
  const now = audio.currentTime + 0.01;
  if (kind === 'plug') {
    // 明亮高音三连叮：D6 → G6 → B6（正弦，~0.4 s 收尾）
    blip(audio, {freq: 1174.66, type: 'sine', start: now, dur: 0.09, peak: 0.16});
    blip(audio, {freq: 1567.98, type: 'sine', start: now + 0.075, dur: 0.09, peak: 0.16});
    blip(audio, {freq: 1975.53, type: 'sine', start: now + 0.15, dur: 0.2, peak: 0.16});
  } else {
    // 低沉下滑“呜”：锯齿波 300 → 110 Hz，过 700 Hz 低通，0.34 s
    blip(audio, {
      freq: 300,
      freqEnd: 110,
      type: 'sawtooth',
      start: now,
      dur: 0.34,
      peak: 0.13,
      lowpass: 700,
    });
  }
}
