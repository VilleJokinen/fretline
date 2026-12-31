/** The browser, the built app and the made-up data that design-shots.ts takes its pictures with. */
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INPUT, type PlayedTakes } from './takes.ts';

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

/** The text alone twice as large, as a browser that enlarges it does. The tab keeps its size: it has a zoom of its own. */
export async function enlarge(page: Page): Promise<void> {
  await page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((e) => !e.closest('.host, .layer, svg'))
      .map((e) => ({ e, size: parseFloat(getComputedStyle(e).fontSize), line: getComputedStyle(e).lineHeight }));
    for (const { e, size, line } of all) {
      e.style.setProperty('font-size', `${size * 2}px`, 'important');
      if (line.endsWith('px')) e.style.setProperty('line-height', `${parseFloat(line) * 2}px`, 'important');
    }
  });
}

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
  // The made-up bands' server knows who changed what, and nothing else.
  await context.route(`${BAND_SERVER}/**`, (route) => {
    const owner = route.request().url().includes('designshotsmika') ? 'Mika' : 'Joni';
    const songs = LIBRARY.flatMap((s, n) =>
      s.band === owner
        ? [
            {
              id: `song${n}`,
              seq: 1,
              ...(s.changed && {
                user: s.changed[0] === 'You' ? PROFILE_ID : s.changed[0].toLowerCase(),
                at: NOW.getTime() - s.changed[1] * 3600_000,
              }),
            },
          ]
        : [],
    );
    return route.request().url().endsWith('/songs/list')
      ? route.fulfill({ json: { songs, members: peopleOf(owner) }, headers: { 'Access-Control-Allow-Origin': '*' } })
      : route.abort();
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

/** A made-up song: its parts as in the drawings ("i2 v8": two bars of intro, eight of verse), with one note a bar. */
interface MadeUp {
  title: string;
  /** Whose band has it; without one it is the user's own, with this artist. */
  band?: 'Mika' | 'Joni';
  artist?: string;
  parts: string;
  key: string;
  tempo: number;
  difficulty: number;
  tags?: string[];
  /** Days ago it was last played. */
  played: number;
  /** Who in the band changed it last, and how many hours ago. */
  changed?: ['Mika' | 'Joni' | 'You', number];
}
/** The two bands, by who owns them, with the name this device gives them, and the people in both. */
const BANDS = { Mika: { called: 'Night Ferry', color: '#e07bb5' }, Joni: { called: 'Cellar Trio', color: '#5cb85c' } };
const PROFILE_ID = 'designshots00000';
const peopleOf = (owner: 'Mika' | 'Joni') =>
  [
    { id: 'mika', name: 'Mika', color: BANDS.Mika.color },
    { id: 'joni', name: 'Joni', color: BANDS.Joni.color },
    { id: PROFILE_ID, name: 'Robin', color: '#4c9be8' },
  ].map((m) => ({ ...m, role: m.name === owner ? 'owner' : 'editor' }));
/** Where the made-up bands live: nothing answers there but `profile` below. */
const BAND_SERVER = 'http://127.0.0.1:9';
const PART_NAMES: Record<string, string> = { i: 'Intro', v: 'Verse', p: 'Pre-chorus', c: 'Chorus', b: 'Bridge', s: 'Solo', r: 'Riff' };
/** The songs of the drawings (docs/design/mockups/home.js), beside Harbour Lights. */
const LIBRARY: MadeUp[] = [
  {
    title: 'Low Ceiling',
    changed: ['Joni', 26],
    band: 'Mika',
    parts: 'i2 v8 p4 c8 v8 p4 c8 b8 c8',
    key: 'Dm',
    tempo: 96,
    difficulty: 3,
    played: 1,
  },
  {
    title: 'Cellar Riff',
    changed: ['Joni', 50],
    band: 'Joni',
    parts: 'r8 v8 r4 v8 c8 r8',
    key: 'C#m',
    tempo: 140,
    difficulty: 4,
    played: 2,
  },
  {
    title: 'Paper Boats',
    changed: ['You', 200],
    band: 'Mika',
    parts: 'v8 c8 v8 c8 b4 s8 c8 i2',
    key: 'G',
    tempo: 124,
    difficulty: 3,
    played: 8,
  },
  {
    title: 'Rust Belt Waltz',
    artist: 'Idle Hands',
    parts: 'r16 b8 r8',
    key: 'Em',
    tempo: 160,
    difficulty: 4,
    tags: ['To learn'],
    played: 30,
  },
  {
    title: 'Night Bus Home',
    changed: ['Mika', 2],
    band: 'Mika',
    parts: 'i4 v8 c8 v8 c8 b8 c8 i4',
    key: 'F',
    tempo: 88,
    difficulty: 2,
    played: 60,
  },
  { title: 'Undertow', band: 'Joni', parts: 'r4 v8 r4 v8 p4 c8 s8 c8', key: 'Bm', tempo: 132, difficulty: 4, played: 66 },
  {
    title: 'Slow Lantern',
    artist: 'Idle Hands',
    parts: 'i4 v16 s16 i4',
    key: 'Am',
    tempo: 72,
    difficulty: 2,
    tags: ['To learn'],
    played: 72,
  },
  {
    title: 'Salt and Rope',
    changed: ['Mika', 60],
    band: 'Mika',
    parts: 'v8 p4 c8 v8 p4 c8 s8 c8',
    key: 'A',
    tempo: 110,
    difficulty: 2,
    played: 100,
  },
  { title: 'Third Rail', band: 'Joni', parts: 'r4 v8 c8 v8 c8 s8 c8 r4', key: 'Gm', tempo: 148, difficulty: 4, played: 120 },
  {
    title: 'Winter Coat',
    changed: ['You', 2900],
    band: 'Mika',
    parts: 'i4 v8 p4 c8 v8 p4 c8 b8 c8',
    key: 'Bb',
    tempo: 76,
    difficulty: 1,
    played: 130,
  },
];

/** Minutes played on Monday, Tuesday and today (a Wednesday), beside the four a day of `history`. The Sunday isn't this week. */
const THIS_WEEK: [daysAgo: number, minutes: number][] = [
  [3, 40],
  [2, 18],
  [1, 34],
  [0.1, 14],
];

/** What an earlier visit would have left of them: files, shared songs with their copies, and a line of practice each. */
function library() {
  const day = 86_400_000;
  return LIBRARY.map((s, n) => {
    const parts = s.parts.split(' ').map((p) => [p[0]!, Number(p.slice(1))] as const);
    const bar = (i: number) => ({ tracks: { gtr: { beats: [{ d: 1, notes: [{ s: 5, f: (i * 5 + n) % 8 }] }] } } });
    // The same name with another length is a section of its own.
    const ids = [...new Set(parts.map(([k, bars]) => `${k}${bars}`))];
    const id = s.band ? `shared-designshots${s.band.toLowerCase()}-song${n}` : `00DESIGNSHOTS1000${n}`;
    return {
      id,
      band: s.band,
      n,
      song: {
        format: 'fretline.song',
        version: 1,
        meta: { title: s.title, artist: s.artist, author: 'user', license: 'original', tags: s.tags ?? [], difficulty: s.difficulty },
        key: s.key,
        tempo: s.tempo,
        timeSignature: [4, 4],
        tracks: [{ id: 'gtr', name: 'Guitar', kind: 'guitar', role: 'lead', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] }],
        sections: ids.map((id) => ({ id, name: PART_NAMES[id[0]!], bars: Array.from({ length: Number(id.slice(1)) }, (_, i) => bar(i)) })),
        arrangement: parts.map(([k, bars]) => `${k}${bars}`),
      },
      changed: s.changed,
      stats: (s.title === 'Low Ceiling' ? THIS_WEEK : [[s.played, 1] as const])
        .map(
          ([ago, min]) =>
            `${JSON.stringify({ t: new Date(NOW.getTime() - ago * day).toISOString(), e: 'session_end', playedMs: min * 60_000 })}\n`,
        )
        .join(''),
      addedAt: NOW.getTime() - (s.played + 30) * day,
    };
  });
}

/** A week and a half of practising: passes per part at the speed where each is clean. */
export function history(): string {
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
  /** Other takes instead of those two. */
  takes?: PlayedTakes;
  page?: 'home' | 'songs' | 'band';
}

/**
 * Someone who has the demo song in their library, with practice history and two takes, more songs, two bands and no first-time
 * messages, in the demo song; with `page` on that page instead. All of it is put into the browser's storage before the app starts, as an earlier visit would
 * have left it (e2e/upgrade.e2e.ts holds every later version of the app to reading that).
 */
export async function player(browser: Browser, url: string, { options, noTakes, takes, page: place }: Visit = {}): Promise<Page> {
  const page = await profile(browser, options);
  await fakeMicrophone(page);
  await page.clock.setFixedTime(NOW);
  await page.goto(url + 'manifest.webmanifest');
  await page.evaluate(
    async ({ song, id, stats, takes, played, addedAt, library, profileId, bandServer, bands }) => {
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
      const own = library
        .filter((s) => !s.band)
        .map((s) => ({
          id: s.id,
          name: `${s.id}.json`,
          format: 'json',
          title: s.song.meta.title,
          artist: s.song.meta.artist,
          addedAt: s.addedAt,
          bytes: new TextEncoder().encode(JSON.stringify(s.song)),
        }));
      await put('fretline', 'id', [[undefined, { ...record, addedAt, bytes }], ...own.map((r): [undefined, unknown] => [undefined, r])]);
      const shared = library
        .filter((s) => s.band)
        .map((s) => ({
          id: s.id,
          // Nobody answers there: the songs are shown from their copies.
          server: bandServer,
          room: `designshots${s.band!.toLowerCase()}`,
          song: `song${s.n}`,
          key: 'made-up',
          title: s.song.meta.title,
          role: 'editor',
          addedAt: s.addedAt,
          seen: 1,
          latest: 1,
          copy: `copy${s.n}`,
          band: { owner: s.band, color: bands[s.band!].color, members: 3 },
          called: bands[s.band!].called,
        }));
      localStorage.setItem('fretline.shared', JSON.stringify(shared));
      for (const s of library) {
        if (s.band) localStorage.setItem(`fretline.shared.cache.${s.id}`, JSON.stringify(JSON.stringify(s.song)));
        localStorage.setItem(`fretline.stats.${s.id}`, s.stats);
      }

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
      if (played) {
        const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        await put('fretline-recordings', null, [
          [`${id}/takes.json`, new TextEncoder().encode(played.index)],
          ...played.files.map(([name, base64]): [string, unknown] => [`${id}/${name}`, bytes(base64)]),
        ]);
      } else if (takes) {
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
        practice: { dailyMinutes: 20 },
        profile: { id: profileId, name: '', color: '#4c9be8' },
      };
      localStorage.setItem('fretline.settings', JSON.stringify(settings));
      localStorage.setItem('fretline.welcomeDone', 'true');
      localStorage.setItem('fretline.lastSong', JSON.stringify(id));
      localStorage.setItem(`fretline.stats.${id}`, stats);
    },
    {
      song: SONG,
      id: SONG_ID,
      stats: history(),
      takes: !noTakes,
      played: takes,
      addedAt: NOW.getTime() - 3600_000,
      library: library(),
      profileId: PROFILE_ID,
      bandServer: BAND_SERVER,
      bands: BANDS,
    },
  );
  await page.goto(url);
  await until(page, "a.current?.title === 'Harbour Lights' && a.score && a.soundFontReady");
  await app(page, 'a.dismissToast();');
  if (place) {
    await app(page, place === 'band' ? "a.showBand('designshotsmika');" : `a.go('${place}');`);
    // Every row has its shape, and the last song its history.
    await until(page, 'a.summaries.settled && a.playedKnown && a.week');
    // Who changed what is asked two seconds after the start.
    await until(page, "a.shared.changes('designshotsmika').length === 5");
    return page;
  }
  await app(page, 'a.showSong();');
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
  await page.addInitScript((name) => {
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
      Object.defineProperty(out.stream.getAudioTracks()[0], 'label', { value: name });
      return out.stream;
    };
  }, INPUT);
}
