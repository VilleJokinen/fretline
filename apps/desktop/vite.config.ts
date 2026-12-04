import { alphaTab } from '@coderline/alphatab-vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [svelte(), alphaTab()],
  // Tauri expects a fixed port and doesn't want the screen cleared.
  clearScreen: false,
  server: { port: Number(process.env.PORT) || 5181, strictPort: true, fs: { allow: ['../..'] } },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
