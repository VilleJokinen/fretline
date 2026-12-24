/** The browser, the built app and the made-up data that design-shots.ts takes its pictures with. */
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SONG = readFileSync(join(import.meta.dirname, 'harbour-lights.json'), 'utf8');
/** The id the demo song has in the browser's library, so that history and takes can be kept under it. */
const SONG_ID = '00DESIGNSHOTS00001';
export const NOW = new Date('2026-12-23T18:00:00Z');

export const SMALL: BrowserContextOptions = { viewport: { width: 1024, height: 640 } };
export const PHONE: BrowserContextOptions = {
  viewport: { width: 375, height: 812 },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 2,
};
export const LIGHT: BrowserContextOptions = { colorScheme: 'light' };

export async function launch(): Promise<Browser> {
  return chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--use-gl=swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      // The same edges every time: no repainting of parts of the screen, one thread, no code picked by processor.
      '--disable-partial-raster',
      '--num-raster-threads=1',
      '--disable-skia-runtime-opts',
    ],
  });
}

/**
 * alphaTab draws the staff lines and its "alphaTab.net" credit as one shape and, on purpose, writes that shape's
 * outline in a random order every time (same area, slightly different edge smoothing). Its drawing runs in a
 * worker, which the page's fixed random numbers don't reach, so the worker gets its own, starting over for every
 * message it is sent. Nothing about what is drawn changes.
 */
const WORKER_SEED = 'let seed=1;Math.random=()=>(seed=(seed*16807)%2147483647)/2147483647;self.addEventListener("message",()=>{seed=1});';

/** A profile of its own, with a fixed date, fixed random numbers and nothing from outside this computer. */
export async function profile(browser: Browser, options: BrowserContextOptions = {}): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    locale: 'en-GB',
    timezoneId: 'UTC',
    serviceWorkers: 'block',
    ...options,
  });
  context.setDefaultTimeout(15_000);
  await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
  await context.route(/worker[^/]*\.js$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: WORKER_SEED + (await response.text()) });
  });
  return context.newPage();
}

/**
 * Runs `code` in the page with the app as `a`. Setting something the app no longer has would do nothing and give
 * a wrong picture without a word, so every `a.something = ` in the code is checked first, and every
 * `s.something = ` inside `updateSettings`.
 */
export function app<T = unknown>(page: Page, code: string): Promise<T> {
  const assigned = (name: string) => [...code.matchAll(new RegExp(`\\b${name}((?:\\.\\w+)*)\\.(\\w+) = `, 'g'))];
  const targets = [
    ...assigned('a').map(([, path, key]) => [`a${path}`, key]),
    ...(code.includes('updateSettings(') ? assigned('s').map(([, path, key]) => [`a.settings${path}`, key]) : []),
  ];
  const checks = targets.map(
    ([object, key]) => `if (!(${object} && '${key}' in ${object})) throw new Error('the app has no ${object}.${key} any more');`,
  );
  return page.evaluate(`(async () => { const a = window.fretline; ${checks.join(' ')} ${code} })()`) as Promise<T>;
}
/** Waits until `code` is true in the page. (Not waitForFunction: the app's content policy blocks it.) */
export async function until(page: Page, code: string, timeout = 30_000): Promise<void> {
  for (const end = Date.now() + timeout; ; await page.waitForTimeout(100)) {
    if (await page.evaluate(`(() => { const a = window.fretline; return !!a && !!(${code}); })()`)) return;
    if (Date.now() > end) throw new Error(`waited in vain for ${code}`);
  }
}

/** A week and a half of practising: passes per part at the speed where each is clean. */
function history(): string {
  const parts: [section: string, bars: number, clean: number, earlier: number, bad: number][] = [
    ['intro', 2, 118, 106, 0],
    ['verse', 4, 100, 88, 1],
    ['chorus', 4, 106, 94, 2],
    ['bridge', 4, 77, 71, 3],
    ['solo', 4, 53, 47, 4],
  ];
  const lines: object[] = [];
  const day = (date: number, part: (typeof parts)[number], bpm: number, grades: ('good' | 'bad')[]) => {
    const [section, bars] = part;
    const at = (second: number) => new Date(Date.UTC(2026, 11, date, 16, 0, second)).toISOString();
    const second = lines.length;
    lines.push({ t: at(second), e: 'session_start' });
    grades.forEach((grade, i) => {
      const range = { section, fromBar: 1, toBar: bars };
      lines.push({ t: at(second + i + 1), e: 'pass', range, speed: bpm / 118, bpm, ms: 9000, grade });
    });
    lines.push({ t: at(second + grades.length + 1), e: 'session_end', playedMs: 240_000 });
  };
  parts.forEach((part, i) => day(10 + i, part, part[3], ['good', 'good', 'good']));
  parts.forEach((part, i) => {
    const [, , clean, , bad] = part;
    day(18 + i, part, clean, [...Array<'bad'>(bad).fill('bad'), 'good', 'good', 'good']);
  });
  return lines.map((line) => JSON.stringify(line) + '\n').join('');
}

export interface Visit {
  options?: BrowserContextOptions;
  /** Without the two takes on the guitar (for the empty and the recording pictures of Tracks). */
  noTakes?: boolean;
}

/**
 * Someone who has the demo song in their library, with practice history and two takes, and no first-time
 * messages. All of it is put into the browser's storage before the app starts, as an earlier visit would
 * have left it (e2e/upgrade.e2e.ts holds every later version of the app to reading that).
 */
export async function player(browser: Browser, url: string, { options, noTakes }: Visit = {}): Promise<Page> {
  const page = await profile(browser, options);
  await fakeMicrophone(page);
  await page.clock.setFixedTime(NOW);
  await page.goto(url + 'manifest.webmanifest');
  await page.evaluate(
    async ({ song, id, stats, takes, addedAt }) => {
      const put = (name: string, keyPath: string | null, entries: [string | undefined, unknown][]) =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open(name, 1);
          open.onupgradeneeded = () => open.result.createObjectStore('files', keyPath ? { keyPath } : undefined);
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const tx = open.result.transaction('files', 'readwrite');
            for (const [key, value] of entries) tx.objectStore('files').put(value, key);
            tx.oncomplete = () => resolve(void open.result.close());
            tx.onerror = () => reject(tx.error);
          };
        });
      const bytes = new TextEncoder().encode(song);
      const record = { id, name: 'harbour-lights.json', format: 'json', title: 'Harbour Lights', artist: 'Night Ferry' };
      await put('fretline', 'id', [[undefined, { ...record, addedAt, bytes }]]);

      /** A take that sounds like picked notes: a tone that swells and dies twice a second. */
      const wav = (seconds: number, hz: number) => {
        // The rate the app keeps takes at.
        const rate = 48000;
        const samples = seconds * rate;
        const view = new DataView(new ArrayBuffer(44 + samples * 2));
        const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
        text(0, 'RIFF');
        view.setUint32(4, 36 + samples * 2, true);
        text(8, 'WAVEfmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, rate, true);
        view.setUint32(28, rate * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        text(36, 'data');
        view.setUint32(40, samples * 2, true);
        for (let i = 0; i < samples; i++) {
          const level = Math.exp(-5 * ((i / rate) % 0.5)) * (0.5 + 0.3 * Math.sin(i / rate));
          view.setInt16(44 + i * 2, 20000 * level * Math.sin((2 * Math.PI * hz * i) / rate), true);
        }
        return new Uint8Array(view.buffer);
      };
      if (takes) {
        const take = (n: number, seconds: number) => ({
          id: `01TAKE000000000000000000${n}A`,
          name: `Take ${n}`,
          file: `01TAKE000000000000000000${n}A.wav`,
          createdAt: `2026-12-2${n}T17:00:00Z`,
          startMs: 0,
          offsetMs: 0,
          durationMs: seconds * 1000,
          device: 'Guitar input',
        });
        const list = [take(1, 16), take(2, 24)];
        const file = { version: 1, tracks: { gtr: { active: list[1]!.id, takes: list } } };
        await put('fretline-recordings', null, [
          [`${id}/takes.json`, new TextEncoder().encode(JSON.stringify(file))],
          [`${id}/${list[0]!.file}`, wav(16, 110)],
          [`${id}/${list[1]!.file}`, wav(24, 147)],
        ]);
      }
      const settings = {
        version: 1,
        theme: 'system',
        display: { practiceHint: false },
        profile: { id: 'designshots00000', name: '', color: '#4c9be8' },
      };
      localStorage.setItem('fretline.settings', JSON.stringify(settings));
      localStorage.setItem('fretline.welcomeDone', 'true');
      localStorage.setItem('fretline.lastSong', JSON.stringify(id));
      localStorage.setItem(`fretline.stats.${id}`, stats);
    },
    { song: SONG, id: SONG_ID, stats: history(), takes: !noTakes, addedAt: NOW.getTime() - 3600_000 },
  );
  await page.goto(url);
  await until(page, "a.current?.title === 'Harbour Lights' && a.score && a.soundFontReady");
  await app(page, 'a.dismissToast();');
  await scoreOnScreen(page);
  return page;
}

/** Fails unless a fret number of the song can be seen, so that a picture of another page can't pass for the song. */
async function scoreOnScreen(page: Page): Promise<void> {
  const seen = `[...document.querySelectorAll('#score svg text')].some((text) => {
    if (!/^[0-9]+$/.test(text.textContent.trim())) return false;
    const box = text.getBoundingClientRect();
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return !!top && !!top.closest('#score');
  })`;
  await until(page, seen, 10_000).catch(() => {
    throw new Error("the song's score isn't visible on screen");
  });
}

/** A tone instead of a microphone. */
export async function fakeMicrophone(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let seed = 1;
    Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    if (!navigator.mediaDevices) return;
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const level = audio.createGain();
      const out = audio.createMediaStreamDestination();
      tone.frequency.value = 110;
      level.gain.value = 0.3;
      tone.connect(level).connect(out);
      tone.start();
      return out.stream;
    };
  });
}
