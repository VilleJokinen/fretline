import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';
import {
  beforeClose,
  isTauri,
  TauriBacking,
  TauriLibrary,
  TauriRecorder,
  TauriRuntime,
  TauriSoundFonts,
  TauriStats,
  TauriStore,
} from './platform/tauri.ts';
import { canRecordInBrowser, WebRecorder } from './recording/webRecorder.ts';
import { BrowserSoundFonts } from './player/soundfonts.ts';
import { BrowserStats } from './practice/stats.ts';
import { STARTUP_KEYS } from './settings/settings.ts';
import type { RecorderBackend } from './recording/backend.ts';

async function boot() {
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
      }
    : {
        stats: new BrowserStats(),
        soundFonts: new BrowserSoundFonts(),
        // e2e tests inject a fake recorder (e2e/recording.e2e.ts).
        recorder:
          (window as unknown as { __fretlineTestRecorder?: RecorderBackend }).__fretlineTestRecorder ??
          (canRecordInBrowser() ? new WebRecorder() : undefined),
      };
  mount(App, { target: document.getElementById('app')!, props });
}

void boot();
