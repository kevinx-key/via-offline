/**
 * USB 插拔提示音（仅 VIA / Vial 键盘）。
 *
 * 用 WebAudio 现场合成，不引音频文件：离线包里不用多带资源，也不会有
 * 播放延迟/解码失败的问题。插入 = 上行三音（“接上了”），拔出 = 下行三音
 * （“断开了”），另外的 USB/HID 设备不经过这里（调用方先判是不是键盘）。
 */
let ctx: AudioContext | undefined;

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

function tone(
  audio: AudioContext,
  freq: number,
  start: number,
  dur: number,
  peak = 0.16,
) {
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, start);
  // 短促的淡入 + 指数衰减尾巴，避免“咔”声。
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(peak, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain);
  gain.connect(audio.destination);
  osc.start(start);
  osc.stop(start + dur + 0.03);
}

export type UsbSoundKind = 'plug' | 'unplug';

/** 播放“键盘插入”或“键盘拔出”提示音。 */
export function playKeyboardSound(kind: UsbSoundKind) {
  const audio = getCtx();
  if (!audio) {
    return;
  }
  const now = audio.currentTime + 0.01;
  if (kind === 'plug') {
    // 上行：A5 → C#6 → E6（明亮、短促）
    tone(audio, 880, now, 0.11);
    tone(audio, 1108.73, now + 0.09, 0.11);
    tone(audio, 1318.51, now + 0.18, 0.22);
  } else {
    // 下行：E6 → C#6 → A5（一耳朵能分清是拔掉）
    tone(audio, 1318.51, now, 0.11);
    tone(audio, 1108.73, now + 0.09, 0.11);
    tone(audio, 880, now + 0.18, 0.24);
  }
}
