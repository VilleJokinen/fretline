import { mount } from 'svelte';
import { backCloses } from './platform/backCloses.ts';
import App from './App.svelte';
import './app.css';
import './forced-colors.css';
import {
  beforeClose,
  isTauri,
  TauriBacking,
  TauriDiagnostics,
  TauriLibrary,
  TauriRecorder,
  TauriRuntime,
  TauriSoundFonts,
  TauriStats,
  TauriStore,
  TauriTokens,
} from './platform/tauri.ts';
import { canRecordInBrowser, WebRecorder } from './recording/webRecorder.ts';
import { BrowserSoundFonts } from './player/soundfonts.ts';
import { BrowserStats } from './practice/stats.ts';
import { STARTUP_KEYS } from './settings/settings.ts';
import type { RecorderBackend } from './recording/backend.ts';
import type { BackingBackend } from './backing/backend.ts';
import { WebBacking } from './backing/webBacking.ts';
import { installCapture, setDiagnosticsBackend } from './support/diagnostics.ts';

const webBacking = () => (typeof indexedDB !== 'undefined' && typeof OfflineAudioContext !== 'undefined' ? new WebBacking() : undefined);

async function boot() {
  // Before anything else, so startup errors are caught too (docs/30).
  if (isTauri()) setDiagnosticsBackend(new TauriDiagnostics());
  installCapture();
  // Side by side: whether a song waits costs the start nothing.
  const tauri = isTauri() && (await Promise.all([TauriStore.create([...STARTUP_KEYS]), TauriRuntime.create()]));
  const props = tauri
    ? {
        store: tauri[0],
        library: new TauriLibrary(),
        runtime: tauri[1],
        stats: new TauriStats(),
        onBeforeClose: beforeClose,
        soundFonts: new TauriSoundFonts(),
        recorder: new TauriRecorder(),
        backing: new TauriBacking(),
        tokens: new TauriTokens(),
      }
    : {
        // e2e tests close the window as the desktop app does (e2e/saving.e2e.ts).
        onBeforeClose: (window as unknown as { __fretlineTestBeforeClose?: typeof beforeClose }).__fretlineTestBeforeClose,
        stats: new BrowserStats(),
        soundFonts: new BrowserSoundFonts(),
        // e2e tests inject a fake recorder (e2e/recording.e2e.ts).
        recorder:
          (window as unknown as { __fretlineTestRecorder?: RecorderBackend }).__fretlineTestRecorder ??
          (canRecordInBrowser() ? new WebRecorder() : undefined),
        // e2e tests inject a fake (e2e/backing.e2e.ts).
        backing: (window as unknown as { __fretlineTestBacking?: BackingBackend }).__fretlineTestBacking ?? webBacking(),
      };
  mount(App, { target: document.getElementById('app')!, props });
  // A phone or tablet's Back closes what is open (platform/backCloses.ts).
  if (!isTauri() && matchMedia('(pointer: coarse)').matches) backCloses();
}

/**
 * Browser build: the offline shell (public/sw.js, docs/32-browser-version.md), so the app opens
 * without a connection and can be installed as an app. Not in dev, where it would serve stale modules.
 */
function registerOfflineShell() {
  if (isTauri() || !import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((e) => console.warn('offline shell not registered', e));
  // Files are kept when first fetched, and most windows, Export and the sound output load on demand (the
  // first visit's own files come before the worker does): fetch the rest once things are quiet, so that
  // everything opens and plays without a connection after one visit.
  void navigator.serviceWorker.ready.then(() => setTimeout(() => void keepForOffline().catch(() => {}), 3000));
}

/** Have the worker keep each file of this build (offline.json, vite.config.ts) that it doesn't have yet. */
async function keepForOffline(): Promise<void> {
  const base = new URL(import.meta.env.BASE_URL, location.href);
  const files = (await (await fetch(new URL('offline.json', base))).json()) as string[];
  for (const file of files) {
    const url = new URL(file, base).href;
    if (await caches.match(url, { ignoreVary: true })) continue;
    // One at a time, and one that fails doesn't stop the others: the next visit tries again.
    await fetch(url)
      .then((r) => r.arrayBuffer())
      .catch(() => {});
  }
}

void boot();
registerOfflineShell();
