export type GlobalKeyEvent = {
  type: 'down' | 'up';
  vk: number;
  scan: number;
  extended: boolean;
  time: number;
};

export type UpdateInfo = {
  version: string;
  url: string;
  sha256: string;
  size: number;
  notes: string;
  page: string;
};

export type UpdateProgress =
  | {phase: 'downloading'; received: number; total: number}
  | {phase: 'verifying' | 'restarting'}
  | {phase: 'error'; error: string};

export type UpdateCheckResult = {
  ok: boolean;
  current: string;
  available: boolean;
  latest?: UpdateInfo;
  error?: string;
  action?: 'update' | 'later' | 'skip' | null;
  install?: {ok: boolean; error?: string} | null;
  silent?: boolean;
  skipped?: boolean;
};

export type NativeBridge = {
  isElectron: boolean;
  platform: string;
  startGlobalCapture: () => Promise<{ok: boolean; active?: boolean; error?: string}>;
  stopGlobalCapture: () => Promise<{ok: boolean; active?: boolean}>;
  setAlwaysOnTop: (value: boolean) => Promise<{ok: boolean; value?: boolean}>;
  setZoom: (value: number) => Promise<{ok: boolean; value?: number}>;
  minimizeWindow: () => Promise<{ok: boolean}>;
  toggleMaximizeWindow: () => Promise<{ok: boolean; maximized?: boolean}>;
  isWindowMaximized: () => Promise<{ok: boolean; maximized: boolean}>;
  closeWindow: () => Promise<{ok: boolean}>;
  setUsbSoundActive: (
    value: boolean,
  ) => Promise<{ok: boolean; muted?: boolean; skipped?: boolean; error?: string}>;
  onWindowMaximizedChange: (
    callback: (maximized: boolean) => void,
  ) => () => void;
  onHidSelectionChanged: (
    callback: (payload?: {allowUnsupported?: boolean}) => void,
  ) => () => void;
  onGlobalKey: (callback: (event: GlobalKeyEvent) => void) => () => void;
  onGlobalCaptureEnded: (
    callback: (payload: {error?: string | null}) => void,
  ) => () => void;
  onGlobalCaptureReady: (callback: (payload: unknown) => void) => () => void;
  getAppInfo: () => Promise<{
    skippedVersion: string;
    launcherPath: string;
    appVersion: string;
  }>;
  checkForUpdate: () => Promise<UpdateCheckResult>;
  onUpdateProgress: (callback: (payload: UpdateProgress) => void) => () => void;
};

declare global {
  interface Window {
    viaNative?: NativeBridge;
  }
}

export const nativeBridge: NativeBridge | undefined =
  typeof window !== 'undefined' ? window.viaNative : undefined;

export const isNativeDesktop = !!nativeBridge?.isElectron;

export const canUseGlobalCapture =
  !!nativeBridge && nativeBridge.platform === 'win32';

/** 桌面版（Electron）才有软件更新能力 */
export const canCheckForUpdates =
  !!nativeBridge && typeof nativeBridge.checkForUpdate === 'function';

/** Electron 桌面版：通知主进程「USB 提示音功能已启用/关闭」，用于给 Windows 系统音静音/还原。 */
export const setUsbSoundActive = (active: boolean) => {
  if (!nativeBridge || typeof nativeBridge.setUsbSoundActive !== 'function') {
    return;
  }
  nativeBridge.setUsbSoundActive(!!active).catch(() => undefined);
};

export const applyUiScale = async (scale: number) => {
  const value = Math.min(1.5, Math.max(0.75, Number(scale) || 1));
  if (nativeBridge) {
    return nativeBridge.setZoom(value);
  }
  // Browser fallback: CSS zoom is supported by Chromium and keeps the layout
  // usable without touching every hard-coded pixel value.
  document.documentElement.style.setProperty('--ui-scale', String(value));
  return {ok: true, value};
};
