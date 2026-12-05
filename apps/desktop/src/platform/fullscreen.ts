/**
 * Fullscreen for practice mode. Esc must stay "stop and return" (docs/07), so:
 * - desktop app: the Tauri window goes fullscreen, which leaves Esc to the page;
 * - browser: the Fullscreen API plus Keyboard Lock where supported, so a tap of
 *   Esc reaches the app and only holding it leaves fullscreen.
 */
import { isTauri } from '@tauri-apps/api/core';

interface KeyboardLock {
  lock?(keys?: string[]): Promise<void>;
  unlock?(): void;
}

export async function setFullscreen(on: boolean): Promise<void> {
  if (isTauri()) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().setFullscreen(on);
    return;
  }
  const keyboard = (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard;
  if (on) {
    await document.documentElement.requestFullscreen?.();
    await keyboard?.lock?.(['Escape']).catch(() => {});
  } else {
    keyboard?.unlock?.();
    if (document.fullscreenElement) await document.exitFullscreen();
  }
}
