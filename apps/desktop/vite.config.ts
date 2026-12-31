import { alphaTab } from '@coderline/alphatab-vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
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

/**
 * Third-party notices (licenses/notices.ts, docs/25-licensing.md): written to public/licenses/ for
 * Settings → About and updates → Licences and, in Tauri builds, to src-tauri/notices/ for the installer. Runs in
 * a Bun subprocess because the generator uses Bun APIs. The build fails if the bundle holds an npm
 * package the notices don't cover.
 */
function thirdPartyNotices(): Plugin {
  let publicDir = '';
  let covered = new Set<string>();
  return {
    name: 'fretline-third-party-notices',
    configResolved(config) {
      publicDir = config.publicDir;
    },
    buildStart() {
      const desktop = Boolean(process.env.TAURI_ENV_PLATFORM);
      const out = join(publicDir, 'licenses');
      // Through a shell: on Windows `bun` may be a .cmd shim, which only a shell runs.
      execSync(`bun "${join(import.meta.dirname, '../../licenses/notices.ts')}" ${desktop ? 'desktop' : 'web'} "${out}"`, {
        stdio: 'inherit',
      });
      if (desktop) {
        const resources = join(import.meta.dirname, 'src-tauri/notices');
        mkdirSync(resources, { recursive: true });
        copyFileSync(join(out, 'THIRD_PARTY_NOTICES.txt'), join(resources, 'THIRD_PARTY_NOTICES.txt'));
      }
      const notices = JSON.parse(readFileSync(join(out, 'notices.json'), 'utf8')) as { components: { kind: string; name: string }[] };
      covered = new Set(notices.components.filter((c) => c.kind === 'npm').map((c) => c.name));
    },
    generateBundle(_options, bundle) {
      const missing = new Set<string>();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of chunk.moduleIds ?? Object.keys(chunk.modules)) {
          const m = /node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)[\\/](?!.*node_modules)/.exec(id);
          const name = m?.[1]?.replace('\\', '/');
          if (name && !name.startsWith('@fretline/') && !covered.has(name)) missing.add(name);
        }
      }
      if (missing.size) {
        this.error(
          `The bundle holds npm packages missing from the third-party notices: ${[...missing].join(', ')}. ` +
            "Add them to a workspace's dependencies, or to BUNDLED_DEV in licenses/inventory.ts.",
        );
      }
    },
  };
}

/**
 * Browser build: offline.json, the files the offline copy (public/sw.js) needs for everything to open
 * after one visit; src/main.ts has them fetched. Not the transcription runtime (15 MB, sw.js skips it
 * too) or the experimental SpessaSynth engine (1.3 MB): those are kept when first used.
 */
function offlineList(): Plugin {
  return {
    name: 'fretline-offline-list',
    generateBundle(_options, bundle) {
      if (process.env.TAURI_ENV_PLATFORM) return;
      const built = Object.keys(bundle).filter((f) => /\.(js|css|woff2)$/.test(f) && !/\/(ort[.-]|spessa)/i.test(f));
      const files = [
        '',
        'manifest.webmanifest',
        'favicon.svg',
        'mark.svg',
        'theme-boot.js',
        'font/Bravura.woff2',
        'soundfont/sonivox.sf2',
        ...built,
      ];
      this.emitFile({ type: 'asset', fileName: 'offline.json', source: JSON.stringify(files) });
    },
  };
}

/**
 * Browser build: the content security policy, as a meta tag because GitHub Pages can't send headers.
 * Built output only: the dev server injects inline styles and scripts of its own, and the desktop app
 * has its policy in tauri.conf.json (a second one would only narrow it).
 */
const WEB_CSP = [
  "default-src 'self'",
  // blob: the recorder's AudioWorklet; wasm-unsafe-eval: transcription and the SoundFont engine.
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  // Any https server: the sync server's address is the user's to set. Plain http only on this computer
  // (serverUrl in shared/client.ts refuses it elsewhere).
  "connect-src 'self' data: blob: https: wss: http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

function webCsp(): Plugin {
  return {
    name: 'fretline-web-csp',
    apply: 'build',
    transformIndexHtml() {
      if (process.env.TAURI_ENV_PLATFORM) return;
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: WEB_CSP }, injectTo: 'head-prepend' }];
    },
  };
}

/**
 * Browser build: a part of the app that didn't load can be asked for again (src/platform/chunks.ts). Vite puts a helper
 * around every `import()`, which knows the files it needs; this puts `arrived` in front of it. Not in the desktop app,
 * whose files are on the disk.
 */
function retryableImports(): Plugin {
  let wrapped = false;
  return {
    name: 'fretline-retryable-imports',
    apply: 'build',
    transform(code, id) {
      if (id !== '\0vite/preload-helper.js' || process.env.TAURI_ENV_PLATFORM) return;
      const name = 'export const __vitePreload =';
      if (!code.includes(name)) return;
      wrapped = true;
      const chunks = JSON.stringify(join(import.meta.dirname, 'src/platform/chunks.ts').replaceAll('\\', '/'));
      return {
        code: `import { arrived } from ${chunks};
${code.replace(name, 'const preload =')}
export const __vitePreload = (load, files, importer) => {
  const first = arrived(files);
  return first ? first.then(() => preload(load, files, importer)) : preload(load, files, importer);
};`,
        map: null,
      };
    },
    generateBundle: {
      // After Vite has put the lists in.
      order: 'post',
      handler(_options, bundle) {
        if (process.env.TAURI_ENV_PLATFORM) return;
        if (!wrapped) this.error("Vite's preload helper has changed: retryableImports in vite.config.ts no longer finds it.");
        // A part that needs no other file has an empty list, not even itself.
        for (const chunk of Object.values(bundle))
          if (chunk.type === 'chunk')
            chunk.code = chunk.code.replace(/import\(([`'"])\.\/([\w.-]+\.js)\1\),\s*\[\]/g, (call, _quote, file) =>
              call.replace('[]', JSON.stringify([posix.join(posix.dirname(chunk.fileName), file)])),
            );
      },
    },
  };
}

export default defineConfig({
  plugins: [
    svelte(),
    alphaTab({ assetOutputDir: false }),
    alphaTabAssets(),
    ortAssets(),
    thirdPartyNotices(),
    offlineList(),
    retryableImports(),
    webCsp(),
  ],
  // Tauri expects a fixed port and doesn't want the screen cleared.
  clearScreen: false,
  server: { port: Number(process.env.PORT) || 5181, strictPort: true, fs: { allow: ['../..'] } },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  // song-core (score import) and the app resolve alphaTab to two installs of the same version (Bun
  // keys installs by peer set): without this the import path loads a second 1.2 MB copy.
  resolve: { dedupe: ['@coderline/alphatab'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
