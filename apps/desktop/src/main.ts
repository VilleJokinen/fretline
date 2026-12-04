import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';
import { isTauri, TauriLibrary, TauriRuntime, TauriStore } from './platform/tauri.ts';

async function boot() {
  const props = isTauri()
    ? { store: await TauriStore.create(['settings', 'lastSong']), library: new TauriLibrary(), runtime: new TauriRuntime() }
    : {};
  mount(App, { target: document.getElementById('app')!, props });
}

void boot();
