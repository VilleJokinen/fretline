import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';
import { beforeClose, isTauri, TauriLibrary, TauriRuntime, TauriSoundFonts, TauriStats, TauriStore } from './platform/tauri.ts';
import { BrowserStats } from './practice/stats.ts';

async function boot() {
  const props = isTauri()
    ? {
        store: await TauriStore.create(['settings', 'lastSong', 'libraryNew']),
        library: new TauriLibrary(),
        runtime: new TauriRuntime(),
        stats: new TauriStats(),
        onBeforeClose: beforeClose,
        soundFonts: new TauriSoundFonts(),
      }
    : { stats: new BrowserStats() };
  mount(App, { target: document.getElementById('app')!, props });
}

void boot();
