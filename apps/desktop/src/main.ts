import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';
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
  const props = isTauri()
    ? {
        store: await TauriStore.create([...STARTUP_KEYS]),
        library: new TauriLibrary(),
        runtime: new TauriRuntime(),
        stats: new TauriStats(),
        onBeforeClose: beforeClose,
        soundFonts: new TauriSoundFonts(),
        recorder: new TauriRecorder(),
        backing: new TauriBacking(),
        tokens: new TauriTokens(),
      }
    : {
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
}

/**
 * Browser build: the offline shell (public/sw.js, docs/32-browser-version.md), so the app opens
 * without a connection and can be installed as an app. Not in dev, where it would serve stale modules.
 */
function registerOfflineShell() {
  if (isTauri() || !import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((e) => console.warn('offline shell not registered', e));
  // Files are kept when first fetched, and Export loads on demand: fetch it once things are quiet, so
  // songs can be exported without a connection even if that is the first time (docs/03#exported-formats).
  void navigator.serviceWorker.ready.then(() =>
    setTimeout(() => {
      const parts = [
        import('./components/ExportDialog.svelte'),
        import('./library/exportSong.ts'),
        import('@fretline/song-core/export-score'),
        import('@coderline/alphatab'),
      ];
      void Promise.allSettled(parts);
    }, 3000),
  );
}

void boot();
registerOfflineShell();
