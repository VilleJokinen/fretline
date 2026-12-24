// Editing a long song: hidden tracks and the MIDI follow after the edit is drawn (AlphaTabPlayer.renderEdit), and
// nothing may show or play the song from before it.
import { expect, test, type Page } from '@playwright/test';
import { generateLongSong } from '../../../packages/fixtures/scripts/generate-long.ts';
import * as songs from './songs.ts';

const app = <T>(page: Page, fn: (a: any) => T) => page.evaluate(`(${fn.toString()})(window.fretline)`) as Promise<T>;

async function openLong(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const song = generateLongSong() as { meta: { title: string }; sections: { repeat?: number }[] };
  song.sections = song.sections.slice(0, 12);
  for (const s of song.sections) delete s.repeat;
  song.meta.title = 'Long E2E';
  await songs.start(page);
  await page.waitForFunction(() => (window as any).fretline?.renderVersion > 0 && (window as any).fretline.soundFontReady);
  await page.evaluate(async (text) => {
    const a = (window as any).fretline;
    a.updateSettings((s: any) => (s.display.tabEditor = true));
    await a.importFiles([new File([text], 'long.json', { type: 'application/json' })]);
  }, JSON.stringify(song));
  await expect.poll(() => app(page, (a) => a.current?.title === 'Long E2E' && !a.rendering && a.timeline?.bars.length)).toBe(300);
  await app(page, (a) => {
    a.enterEdit(1);
    // As on a slow computer: the MIDI waits for a pause in the typing.
    a.player.midiCostMs = 1000;
    a.player.api.midiEventsPlayedFilter = [128]; // MidiEventType.NoteOn
    a.heard = [];
    a.player.api.midiEventsPlayed.on((e: any) => e.events.forEach((x: any) => a.heard.push([x.track, x.noteKey])));
  });
  await expect.poll(() => app(page, (a) => a.editing && !a.rendering && a.editTrack === 1 && !!a.editCaret)).toBe(true);
  return errors;
}

const place = (page: Page, bar: number, beat = 0) =>
  page.evaluate(
    ([bar, beat]) => {
      const a = (window as any).fretline;
      a.editor.place({ trackId: 'gtr2', bar, beat, string: 1 });
      a.editCaret = a.editor.caret;
    },
    [bar!, beat!],
  );
/** The lookups the caret and the cursor use find the edited beat in the drawn score. */
const caretDrawn = (page: Page) =>
  app(page, (a) => {
    const c = a.editCaret;
    return !!a.player.caretBox(a.editTrack, c.bar, c.beat, c.string);
  });
const waiting = (page: Page) => app(page, (a) => a.player.midiPending !== null);

test('Play right after a note plays that note, from the caret', async ({ page }) => {
  const errors = await openLong(page);
  await place(page, 40);
  const pitch = await page.evaluate(() => {
    const a = (window as any).fretline;
    a.runEdit({ kind: 'fretAt', string: 1, fret: 24 });
    const note = a.player.api.score.tracks[1].staves[0].bars[40].voices[0].beats[0].notes.find((n: any) => n.fret === 24);
    const old = a.player.midiPending !== null;
    a.heard.length = 0;
    a.playPause();
    return { pitch: note.realValue, old, start: a.timeline.bars[40].startTick, from: a.playStartTick };
  });
  expect(pitch.old).toBe(true);
  expect(pitch.from).toBe(pitch.start);
  await expect.poll(() => app(page, (a) => a.heard.length)).toBeGreaterThan(0);
  expect(await app(page, (a) => a.heard)).toContainEqual([1, pitch.pitch]);
  await app(page, (a) => a.playPause());
  // The player says it stopped a moment later; before that, playPause pauses again.
  await expect.poll(() => app(page, (a) => a.playing)).toBe(false);
  // Edited while it plays: every track is there at once, and it plays on.
  await app(page, (a) => a.playPause());
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
  await app(page, (a) => a.runEdit({ kind: 'fretAt', string: 1, fret: 3 }));
  expect(await app(page, (a) => a.player.builder.missing)).toBe(0);
  await expect.poll(() => app(page, (a) => a.playing && a.player.tickPosition > a.timeline.bars[40].startTick)).toBe(true);
  expect(errors).toEqual([]);
});

test('a typed note is drawn and heard before the MIDI is made; the position stays, and undo takes it back', async ({ page }) => {
  const errors = await openLong(page);
  await app(page, (a) => a.seekBar(20));
  const tick = await app(page, (a) => a.timeline.bars[20].startTick);
  await place(page, 60, 1);
  const before = await page.evaluate(() => {
    const a = (window as any).fretline;
    a.played = 0;
    const play = a.player.api.playBeat.bind(a.player.api);
    a.player.api.playBeat = (b: any) => (a.played++, play(b));
    return JSON.stringify(a.editor.song);
  });
  const version = await app(page, (a) => a.renderVersion);
  await page.keyboard.press('9');
  await expect.poll(() => app(page, (a) => a.renderVersion)).toBeGreaterThan(version);
  expect(await app(page, (a) => a.played)).toBe(1);
  expect(await caretDrawn(page)).toBe(true);
  await expect(page.locator('.caret')).toBeVisible();
  await expect.poll(() => waiting(page), { timeout: 5000 }).toBe(false);
  expect(await app(page, (a) => a.player.builder.missing)).toBe(0);
  expect(Math.abs((await app(page, (a) => a.player.tickPosition)) - tick)).toBeLessThanOrEqual(10);

  await page.keyboard.press('Shift+ArrowRight');
  const selection = await app(page, (a) => JSON.stringify(a.editSelection));
  expect(selection).not.toBe('null');
  await page.keyboard.press('Control+z');
  expect(await app(page, (a) => JSON.stringify(a.editor.song))).toBe(before);
  await expect
    .poll(() => app(page, (a) => a.player.score.tracks[1].staves[0].bars[60].voices[0].beats[1].notes.some((n: any) => n.fret === 9)))
    .toBe(false);
  expect(errors).toEqual([]);
});

test('right after a new bar: going to a bar, Play and undo go by the new bars', async ({ page }) => {
  const errors = await openLong(page);
  await place(page, 10);
  const at = await page.evaluate(() => {
    const a = (window as any).fretline;
    a.runEdit({ kind: 'insertBar', where: 'after' });
    const stale = a.timeline.bars.length;
    a.seekBar(300);
    return { stale, bars: a.timeline.bars.length, bar: a.bar, tick: a.player.tickPosition, start: a.timeline.bars[300]?.startTick };
  });
  expect(at.stale).toBe(300);
  expect(at.bars).toBe(301);
  expect(at.bar).toBe(300);
  expect(at.tick).toBe(at.start);

  // Another one, then Play from the caret in it: the bar list is up to date by then.
  const from = await page.evaluate(() => {
    const a = (window as any).fretline;
    a.runEdit({ kind: 'insertBar', where: 'after' });
    a.playPause();
    return { from: a.playStartTick, start: a.timeline.bars[a.editCaret.bar].startTick, bars: a.timeline.bars.length };
  });
  expect(from.bars).toBe(302);
  expect(from.from).toBe(from.start);
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
  await app(page, (a) => a.playPause());
  expect(await caretDrawn(page)).toBe(true);

  // Left alone, the bar list follows without a pause in the typing.
  await app(page, (a) => a.runEdit({ kind: 'undo' }));
  await expect.poll(() => app(page, (a) => a.timeline.bars.length)).toBe(301);
  await app(page, (a) => a.runEdit({ kind: 'undo' }));
  await expect.poll(() => app(page, (a) => a.timeline.bars.length)).toBe(300);
  expect(await app(page, (a) => a.player.score.tracks.every((t: any) => t.staves[0].bars.length === 300))).toBe(true);
  expect(errors).toEqual([]);
});
