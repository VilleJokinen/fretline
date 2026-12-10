import { alphaTab } from '@coderline/alphatab-vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { createRequire } from 'node:module';
import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * alphaTab's plugin copies every font and SoundFont format it ships (7.4 MB). WebView2 only ever
 * loads Bravura.woff2 (FONT_SOURCES in AlphaTabPlayer.ts) and the SF2, and Tauri embeds the whole
 * dist folder in the executable, so copy just those plus their licenses.
 */
const ALPHATAB_ASSETS = [
  'font/Bravura.woff2',
  'font/Bravura-OFL.txt',
  'font/Bravura-FONTLOG.txt',
  'soundfont/sonivox.sf2',
  'soundfont/LICENSE',
  'soundfont/README.md',
];

function alphaTabAssets(): Plugin {
  let publicDir = '';
  return {
    name: 'fretline-alphatab-assets',
    configResolved(config) {
      publicDir = config.publicDir;
    },
    async buildStart() {
      // Resolves to alphaTab's dist/ folder, where font/ and soundfont/ live.
      const src = dirname(createRequire(import.meta.url).resolve('@coderline/alphatab'));
      // Clear out copies of the full set left by earlier builds.
      await Promise.all(['font', 'soundfont'].map((d) => rm(join(publicDir, d), { recursive: true, force: true })));
      for (const file of ALPHATAB_ASSETS) {
        await mkdir(dirname(join(publicDir, file)), { recursive: true });
        await cp(join(src, file), join(publicDir, file));
      }
    },
  };
}

/**
 * Transcription in the browser (recording/webActivations.ts): onnxruntime-web's single-threaded WASM
 * runtime and the Basic Pitch model, served from public/ort/ and fetched only when someone transcribes.
 * Skipped in Tauri builds: the desktop app transcribes in Rust.
 */
function ortAssets(): Plugin {
  let publicDir = '';
  return {
    name: 'fretline-ort-assets',
    configResolved(config) {
      publicDir = config.publicDir;
    },
    async buildStart() {
      // The desktop app transcribes in Rust: don't embed 15 MB it never loads.
      if (process.env.TAURI_ENV_PLATFORM) return;
      const dist = dirname(createRequire(import.meta.url).resolve('onnxruntime-web/wasm'));
      const out = join(publicDir, 'ort');
      await rm(out, { recursive: true, force: true });
      await mkdir(out, { recursive: true });
      for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) await cp(join(dist, f), join(out, f));
      await cp(join(import.meta.dirname, 'src-tauri/models/basic-pitch/nmp.onnx'), join(out, 'nmp.onnx'));
    },
  };
}

export default defineConfig({
  plugins: [svelte(), alphaTab({ assetOutputDir: false }), alphaTabAssets(), ortAssets()],
  // Tauri expects a fixed port and doesn't want the screen cleared.
  clearScreen: false,
  server: { port: Number(process.env.PORT) || 5181, strictPort: true, fs: { allow: ['../..'] } },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
