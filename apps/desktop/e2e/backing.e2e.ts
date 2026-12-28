// Backing tracks (docs/26) with a fake backend in the page: import, the view, the side panel, errors,
// and the 1024×640 minimum window.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as songs from './songs.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

/** A 16-bit stereo WAV of `seconds` with a click every 0.5 s, the first after `leadMs` of silence. */
function wav(seconds: number, rate = 44100, leadMs = 0): Buffer {
  const frames = Math.round(seconds * rate);
  const b = Buffer.alloc(44 + frames * 4);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + frames * 4, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 4, 28);
  b.writeUInt16LE(4, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++) {
    const k = i - Math.round((leadMs * rate) / 1000);
    const t = (k % (rate / 2)) / rate;
    const v = k < 0 ? 0 : Math.round(Math.sin(2 * Math.PI * 220 * t) * Math.exp(-t * 20) * 20000);
    b.writeInt16LE(v, 44 + i * 4);
    b.writeInt16LE(v, 46 + i * 4);
  }
  return b;
}

/** Fake BackingBackend: files in memory, decoded with Web Audio. */
function installFake() {
  const files = new Map<string, Uint8Array>();
  const staged = new Map<string, { song: string; name: string; bytes: Uint8Array }>();
  let n = 0;
  const err = (o: object) => {
    throw new Error(JSON.stringify(o));
  };
  const fake = {
    files,
    async stage(song: string, src: { file: Blob; name: string }) {
      const ext = src.name.split('.').pop()!.toLowerCase();
      if (!['mp3', 'wav', 'flac', 'ogg', 'm4a'].includes(ext)) err({ code: 'unsupported', detail: `${ext.toUpperCase()} isn't supported` });
      const token = `t${++n}`;
      staged.set(token, { song, name: src.name, bytes: new Uint8Array(await src.file.arrayBuffer()) });
      return token;
    },
    async finish(token: string) {
      const s = staged.get(token)!;
      let buf: AudioBuffer;
      try {
        buf = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(s.bytes.slice().buffer);
      } catch {
        return err({ code: 'damaged', atMs: 0, detail: 'no audio could be decoded' });
      }
      staged.delete(token);
      const id = `01CLIP${++n}`;
      const ext = s.name.split('.').pop()!.toLowerCase();
      files.set(`${s.song}/${id}.${ext}`, s.bytes);
      return {
        id,
        file: `${id}.${ext}`,
        peaks: '',
        codec: 'pcm',
        sampleRate: buf.sampleRate,
        channels: buf.numberOfChannels,
        frames: buf.length,
        durationMs: (buf.length / buf.sampleRate) * 1000,
        bytes: s.bytes.length,
        partial: false,
      };
    },
    async cancel(token: string) {
      staged.delete(token);
    },
    async read(song: string, file: string) {
      return files.get(`${song}/${file}`) ?? null;
    },
    async writeIndex(song: string, text: string) {
      files.set(`${song}/clips.json`, new TextEncoder().encode(text));
    },
    async delete(song: string, file: string) {
      files.delete(`${song}/${file}`);
    },
    async openWrite(song: string, file: string) {
      const parts: Uint8Array[] = [];
      return {
        async write(b: Uint8Array) {
          parts.push(b.slice());
        },
        async close() {
          const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
          let at = 0;
          for (const p of parts) out.set(p, (at += p.length) - p.length);
          files.set(`${song}/${file}`, out);
        },
        async abort() {},
      };
    },
    async sizes() {
      return {};
    },
    async decode(song: string, file: string) {
      const bytes = files.get(`${song}/${file}`)!;
      return new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes.slice().buffer);
    },
  };
  (window as any).__fretlineTestBacking = fake;
  // A recorder that only exports (WAV files into memory), for the export test.
  const exported = new Map<string, Uint8Array>();
  (window as any).__exported = exported;
  const takeFiles = new Map<string, Uint8Array>();
  (window as any).__fretlineTestRecorder = {
    inputs: async () => [],
    open: async () => ({ id: 'x', name: 'x', sampleRate: 48000, channels: 1 }),
    close: async () => {},
    clockNow: async () => performance.now(),
    begin: async () => 0,
    end: async () => ({ info: { frames: 0, sampleRate: 48000, overruns: 0, stamps: [], beganAtMs: 0 }, samples: new ArrayBuffer(0) }),
    onLevel: async () => () => {},
    onError: async () => () => {},
    read: async (song: string, file: string) => takeFiles.get(`${song}/${file}`) ?? null,
    write: async (song: string, file: string, bytes: Uint8Array) => void takeFiles.set(`${song}/${file}`, bytes.slice()),
    delete: async (song: string, file: string) => void takeFiles.delete(`${song}/${file}`),
    exportDir: async () => '/fake/export',
    exportDefaultFolder: async () => '/fake',
    pickExportFolder: async () => null,
    exportWrite: async (dir: string, name: string, bytes: Uint8Array) => {
      exported.set(name, bytes.slice());
      return `${dir}/${name}`;
    },
    reveal: async () => {},
  };
}

const evaluate = <T>(page: Page, fn: () => T) => page.evaluate(fn);

async function openSong(page: Page, fake = true) {
  if (fake) await page.addInitScript(installFake);
  await songs.start(page);
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Backing E2E';
  await songs.importFile(page, { name: 'bt.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(async () => evaluate(page, () => (window as any).fretline.current?.title)).toBe('Backing E2E');
  await expect
    .poll(async () => evaluate(page, () => !!(window as any).fretline.score && (window as any).fretline.soundFontReady), {
      timeout: 20_000,
    })
    .toBe(true);
}

/** What is selected in Tracks: the side panel. */
const panel = (page: Page) => page.locator('.side.take');

async function importAudio(page: Page, name: string, buffer: Buffer) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import audio' }).click();
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer });
}

test('imports a clip, lines it up, plays it, removes it with undo', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openSong(page);
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  const view = page.getByRole('region', { name: 'Backing tracks' });
  await expect(view).toBeVisible();
  // What can be added is said in a window, from the button under the lanes.
  await view.getByRole('button', { name: 'Add audio' }).click();
  const add = page.getByRole('dialog', { name: 'Add a backing track' });
  await expect(add).toContainText('MP3, WAV, FLAC, OGG or M4A, up to 15 min and 200 MB a file');
  await page.keyboard.press('Escape');
  await expect(add).toBeHidden();
  await expect(view.getByRole('button', { name: 'Add audio' })).toBeFocused();

  await importAudio(page, 'Riff backing.wav', wav(4));
  const clip = view.getByRole('button', { name: /^Riff backing, starts at/ });
  await expect(clip).toBeVisible();
  await expect.poll(async () => evaluate(page, () => (window as any).fretline.backing.importing)).toBeNull();
  await expect(page.getByRole('complementary', { name: 'Riff backing' })).toBeVisible();
  await expect
    .poll(async () => evaluate(page, () => !!(window as any).fretline.backing.bufferOf((window as any).fretline.backing.list[0].id)))
    .toBe(true);

  await panel(page)
    .getByRole('button', { name: 'Later' })
    .click({ modifiers: ['Shift'] });
  await panel(page).getByRole('button', { name: 'Earlier' }).click();
  expect(await evaluate(page, () => (window as any).fretline.backing.list[0].offsetMs)).toBe(9);
  await panel(page).getByRole('switch', { name: 'Repeat to fill the song' }).check();
  expect(await evaluate(page, () => (window as any).fretline.backing.list[0].repeat)).toBe(true);
  // Saved to clips.json (debounced).
  await expect
    .poll(async () =>
      evaluate(page, () => [...(window as any).__fretlineTestBacking.files.keys()].some((k: string) => k.endsWith('clips.json'))),
    )
    .toBe(true);

  // It plays with the song, and is silent at other speeds.
  await evaluate(page, () => (window as any).fretline.playPause());
  await expect.poll(async () => evaluate(page, () => (window as any).fretline.backing.player.clipIds.length)).toBe(1);
  await evaluate(page, () => (window as any).fretline.stop());
  await evaluate(page, () => (window as any).fretline.setSpeed(0.75));
  await expect(view.getByText('Backing is silent below 100 % speed')).toBeVisible();
  expect(await evaluate(page, () => (window as any).fretline.backing.player.silent)).toBe(true);
  await evaluate(page, () => (window as any).fretline.setSpeed(1));

  // Remove, Undo, remove again: the file goes once the toast is gone.
  await clip.click();
  await page.keyboard.press('Delete');
  await expect(clip).toBeHidden();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(clip).toBeVisible();
  await panel(page).getByRole('button', { name: 'Remove clip' }).click();
  await expect(clip).toBeHidden();
  const audioFiles = () =>
    evaluate(page, () => [...(window as any).__fretlineTestBacking.files.keys()].filter((k: string) => k.endsWith('.wav')).length);
  await expect.poll(audioFiles, { timeout: 12_000 }).toBe(0);

  // Esc stays in Tracks; the Play tab goes back to the score.
  await page.keyboard.press('Escape');
  await expect(view).toBeVisible();
  await page.getByRole('tab', { name: 'Play', exact: true }).click();
  await expect(view).toBeHidden();
  expect(errors).toEqual([]);
});

test('import errors: unsupported and unreadable files', async ({ page }) => {
  await openSong(page);
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  const view = page.getByRole('region', { name: 'Backing tracks' });
  await importAudio(page, 'Intro-theme.wma', Buffer.from('nope'));
  await expect(page.getByRole('alertdialog')).toContainText("“Intro-theme.wma” can't be imported");
  await expect(page.getByRole('alertdialog')).toContainText("WMA isn't supported");
  await page.getByRole('alertdialog').getByRole('button', { name: 'Close' }).click();
  await importAudio(page, 'track03.mp3', Buffer.from('not really an mp3'));
  await expect(page.getByRole('alertdialog')).toContainText("Couldn't read “track03.mp3”");
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toBeHidden();
  await expect(view).toBeVisible();
});

test('fits the 1024×640 minimum window', async ({ page }) => {
  await openSong(page);
  await page.setViewportSize({ width: 1024, height: 640 });
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  const view = page.getByRole('region', { name: 'Backing tracks' });
  await importAudio(page, 'Backing.wav', wav(3));
  await expect(view.getByRole('button', { name: /^Backing, starts at/ })).toBeVisible();
  // The panel opens for the new file, over the card. All of it can be reached, and it stays inside the window.
  await expect(panel(page).getByRole('button', { name: 'Find the beat' })).toBeInViewport();
  await panel(page).getByLabel('Fade, ms').scrollIntoViewIfNeeded();
  await expect(panel(page).getByLabel('Fade, ms')).toBeInViewport();
  const box = await view.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(640);
  const insp = await panel(page).boundingBox();
  expect(insp!.y + insp!.height).toBeLessThanOrEqual(box!.y + box!.height + 1);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});

test('lines a clip up: find the beat, undo, drag with snap, mark beat', async ({ page }) => {
  await openSong(page);
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  const view = page.getByRole('region', { name: 'Backing tracks' });
  await importAudio(page, 'Clicks.wav', wav(6, 44100, 300));
  const clip = view.getByRole('button', { name: /^Clicks, starts at/ });
  await expect(clip).toBeVisible();
  await expect.poll(async () => evaluate(page, () => (window as any).fretline.backing.importing)).toBeNull();
  const offset = () => evaluate(page, () => (window as any).fretline.backing.list[0].offsetMs as number);

  // Find the beat: the first click (300 ms into the file) goes on bar 1.
  await panel(page).getByRole('button', { name: 'Find the beat' }).click();
  await expect.poll(async () => Math.abs((await offset()) + 300)).toBeLessThan(10);
  const clipState = await evaluate(page, () => (window as any).fretline.backing.list[0]);
  expect(Math.abs(clipState.fileBpm - 120)).toBeLessThan(2);
  await expect(panel(page).getByText(/First beat/)).toBeVisible();

  // Undo puts it back.
  await page.getByRole('button', { name: 'Undo clip change' }).click();
  expect(await offset()).toBe(0);
  await page.getByRole('button', { name: 'Redo clip change' }).click();
  expect(Math.abs((await offset()) + 300)).toBeLessThan(10);

  // Drag with snap to beat: the first beat lands on a beat of the 140 BPM grid.
  const box = (await clip.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  const c = await evaluate(page, () => (window as any).fretline.backing.list[0]);
  const beat = 60000 / 140;
  const at = c.offsetMs + c.firstBeatMs;
  expect(at).toBeGreaterThan(0);
  expect(Math.abs(at / beat - Math.round(at / beat))).toBeLessThan(0.01);

  // Mark beat: click the second click; it goes on the nearest beat.
  await panel(page).getByRole('button', { name: 'Mark first beat' }).click();
  await expect(panel(page).getByText(/Click a hit in the waveform/)).toBeVisible();
  const pxPerMs = (await clip.boundingBox())!.width / c.durationMs;
  const b2 = (await clip.boundingBox())!;
  await page.mouse.click(b2.x + (800 + 15) * pxPerMs, b2.y + b2.height / 2);
  await expect.poll(async () => evaluate(page, () => (window as any).fretline.backing.detecting)).toBeNull();
  const m = await evaluate(page, () => (window as any).fretline.backing.list[0]);
  const hit = m.offsetMs + 800;
  expect(Math.abs(hit / beat - Math.round(hit / beat)) * beat).toBeLessThan(10);
});

test('exports a Backing stem and includes it in the mix, placed at its offset', async ({ page }) => {
  await openSong(page);
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  const view = page.getByRole('region', { name: 'Backing tracks' });
  await importAudio(page, 'Clicks.wav', wav(2));
  await expect(view.getByRole('button', { name: /^Clicks, starts at/ })).toBeVisible();
  await expect.poll(async () => evaluate(page, () => (window as any).fretline.backing.importing)).toBeNull();
  await panel(page).getByLabel('Offset').fill('500');
  await panel(page).getByLabel('Offset').press('Enter');
  // Mute the tab's tracks so the mix is the backing alone.
  await evaluate(page, () => (window as any).fretline.mixer.forEach((t: any) => (window as any).fretline.toggleMute(t.index)));
  await page.getByRole('button', { name: 'Export mix' }).click();
  await page.getByRole('dialog', { name: 'Recording', exact: true }).locator('button.primary').click();
  await expect(page.getByRole('dialog').getByText(/Backing tracks included/)).toBeVisible({ timeout: 30_000 });
  const r = await evaluate(page, async () => {
    const files: Map<string, Uint8Array> = (window as any).__exported;
    const first = async (name: string) => {
      const bytes = [...files].find(([k]) => k.endsWith(name))![1];
      const b = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes.slice().buffer);
      const d = b.getChannelData(0);
      return { at: d.findIndex((v) => Math.abs(v) > 0.05), rate: b.sampleRate, len: b.length };
    };
    return { names: [...files.keys()], stem: await first('Backing.wav'), mix: await first('Mix.wav') };
  });
  expect(r.names.some((n) => /^\d\d Backing\.wav$/.test(n))).toBe(true);
  // The first click is at 500 ms: sample 24 000 at 48 kHz, in the stem and the mix.
  expect(Math.abs(r.stem.at - 24_000)).toBeLessThan(5);
  expect(Math.abs(r.mix.at - 24_000)).toBeLessThan(5);
  expect(r.stem.len).toBe(r.mix.len);
});

test('shares a song with its backing audio and imports it back', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openSong(page);
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  const view = page.getByRole('region', { name: 'Backing tracks' });
  const audio = wav(2);
  await importAudio(page, 'Loop.wav', audio);
  await expect(view.getByRole('button', { name: /^Loop, starts at/ })).toBeVisible();
  await panel(page)
    .getByRole('button', { name: 'Later' })
    .click({ modifiers: ['Alt'] });
  const firstId = (await evaluate(page, () => (window as any).fretline.current.id)) as string;
  await page.keyboard.press('Escape');

  await songs.menu(page, 'Backing E2E', 'Share');
  await page.getByRole('menuitem', { name: 'As a file' }).click();
  const dialog = page.getByRole('dialog', { name: /Share/ });
  const box = dialog.getByRole('checkbox', { name: /Include backing audio/ });
  await expect(box).toBeChecked();
  await expect(dialog).toContainText('1 clip');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();
  const bundle = readFileSync(await (await download).path());
  expect(bundle.includes('backing/clips.json')).toBe(true);
  await expect(page.locator('.toast')).toContainText('and 1 backing track');

  await songs.importFile(page, { name: 'Backing E2E.fretline', mimeType: 'application/zip', buffer: bundle });
  await expect.poll(() => evaluate(page, () => (window as any).fretline.current?.id)).not.toBe(firstId);
  await expect
    .poll(() => evaluate(page, () => (window as any).fretline.backing.list.map((c: any) => [c.name, c.offsetMs])))
    .toEqual([['Loop', 100]]);
  const sizes = await evaluate(page, () => {
    const a = (window as any).fretline;
    const f = (window as any).__fretlineTestBacking.files;
    return [f.get(`${a.current.id}/${a.backing.list[0].file}`)?.length, a.backing.list[0].bytes];
  });
  expect(sizes).toEqual([audio.length, audio.length]);
  expect(errors).toEqual([]);
});

test('browser build: imports into IndexedDB with decodeAudioData and keeps it across a reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openSong(page, false);
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  const view = page.getByRole('region', { name: 'Backing tracks' });
  await importAudio(page, 'Web loop.wav', wav(3));
  await expect(view.getByRole('button', { name: /^Web loop, starts at/ })).toBeVisible();
  await expect.poll(() => evaluate(page, () => (window as any).fretline.backing.importing)).toBeNull();
  const clip = await evaluate(page, () => {
    const c = (window as any).fretline.backing.list[0];
    return { rate: c.sampleRate, frames: c.frames, codec: c.codec, peaks: c.peaks };
  });
  expect(clip.rate).toBe(48000);
  expect(Math.abs(clip.frames - 3 * 48000)).toBeLessThan(10);
  expect(clip.codec).toBe('pcm');
  await panel(page)
    .getByRole('button', { name: 'Later' })
    .click({ modifiers: ['Shift'] });
  await expect
    .poll(() =>
      evaluate(page, () =>
        (window as any).fretline.backing.backend
          .read((window as any).fretline.current.id, 'clips.json')
          .then((b: Uint8Array | null) => !!b && new TextDecoder().decode(b).includes('"offsetMs": 10')),
      ),
    )
    .toBe(true);

  // An unsupported file gets the error window, not an exception.
  await importAudio(page, 'notes.txt.mp3', Buffer.from('not audio at all'));
  await expect(page.getByText(/can't be imported|Couldn't read/)).toBeVisible();
  await page.keyboard.press('Escape');

  await songs.reload(page);
  await expect.poll(() => evaluate(page, () => !!(window as any).fretline.score), { timeout: 20_000 }).toBe(true);
  await expect
    .poll(() => evaluate(page, () => (window as any).fretline.backing.list.map((c: any) => [c.name, c.offsetMs])))
    .toEqual([['Web loop', 10]]);
  await expect
    .poll(() => evaluate(page, () => !!(window as any).fretline.backing.bufferOf((window as any).fretline.backing.list[0].id)))
    .toBe(true);
  expect(errors).toEqual([]);
});

test('docs/27 M5: a clip becomes a take of a track, and a take is copied back to the clips', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openSong(page);
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  const view = page.getByRole('region', { name: 'Backing tracks' });
  await importAudio(page, 'DI guitar.wav', wav(2, 44100, 200));
  await expect(view.getByRole('button', { name: /^DI guitar, starts at/ })).toBeVisible();
  await expect.poll(async () => evaluate(page, () => (window as any).fretline.backing.importing)).toBeNull();
  await panel(page).getByLabel('Offset').fill('500');
  await panel(page).getByLabel('Offset').press('Enter');

  await panel(page).getByLabel('Use as take of').selectOption({ label: 'Bass' });
  await panel(page).getByRole('button', { name: 'Add take' }).click();
  const take = () =>
    evaluate(page, () => {
      const f = (window as any).fretline;
      const i = f.mixer.findIndex((t: any) => t.name === 'Bass');
      const t = f.rec.activeOf(i);
      return t && { name: t.name, startMs: t.startMs, offsetMs: t.offsetMs, durationMs: t.durationMs, clipMuted: f.backing.list[0].mute };
    });
  await expect.poll(take).toMatchObject({ name: 'DI guitar', startMs: 500, offsetMs: 0, clipMuted: true });
  expect(Math.abs((await take())!.durationMs - 2000)).toBeLessThan(5);
  // The take's audio is the clip at 48 kHz: its first click 200 ms in.
  const firstClick = await evaluate(page, () => {
    const f = (window as any).fretline;
    const t = f.rec.activeOf(f.mixer.findIndex((x: any) => x.name === 'Bass'));
    return f.rec.audio.get(t.id).findIndex((v: number) => Math.abs(v) > 0.05);
  });
  expect(Math.abs(firstClick - 9600)).toBeLessThan(5);

  // The panel shows it; Copy to clips adds a clip at the same place and the track goes back to the synth.
  const insp = page.getByRole('complementary', { name: 'DI guitar', exact: true });
  await expect(insp).toBeVisible();
  await insp.getByRole('button', { name: 'Copy to clips' }).click();
  await expect.poll(async () => evaluate(page, () => (window as any).fretline.backing.list.length)).toBe(2);
  expect(await evaluate(page, () => (window as any).fretline.backing.list[1].offsetMs)).toBe(500);
  await expect.poll(take).toBeNull();
  expect(errors).toEqual([]);
});
