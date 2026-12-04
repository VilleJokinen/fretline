import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';
import { isTauri, TauriLibrary, TauriStore } from './platform/tauri.ts';

async function boot() {
  const props = isTauri() ? { store: await TauriStore.create(['settings', 'lastSong']), library: new TauriLibrary() } : {};
  mount(App, { target: document.getElementById('app')!, props });
}

void boot();
