// E0 spike (not for merge): measures alphaTab re-render cost for editor keystrokes
// and prototypes the caret mapping. Driven from Playwright via window.bench.
import * as alphaTab from '@coderline/alphatab';
import { toAlphaTex, type Song } from '@fretline/song-core';
import base from '../../../packages/fixtures/valid/claude-m0-three-section-song.json';

const FONT_SOURCES = new Map([[alphaTab.FontFileFormat.Woff2, '/font/Bravura.woff2']]);
let api: alphaTab.AlphaTabApi;
let song: Song;
let tracks: number[] = [0];

/** A song of exactly n distinct written bars, built by cycling the fixture's bars. */
function makeSong(n: number): Song {
  const src = structuredClone(base) as Song;
  const pool = src.sections.flatMap((s) => s.bars);
  const sections: Song['sections'] = [];
  for (let i = 0; i < n; i += 8) {
    const bars = [];
    for (let j = i; j < Math.min(n, i + 8); j++) bars.push(structuredClone(pool[j % pool.length]));
    // A meter must be stated where a section may follow a different one.
    sections.push({ id: `s${i}`, name: `S${i / 8 + 1}`, bars });
  }
  delete (src as Partial<Song>).arrangement;
  return { ...src, sections };
}

function waitRender(): Promise<number> {
  const t0 = performance.now();
  return new Promise((res) => {
    const off = api.postRenderFinished.on(() => {
      off();
      res(performance.now() - t0);
    });
  });
}

function create(layout: 'page' | 'horizontal', lazy: boolean, noteBounds: boolean) {
  api?.destroy();
  const el = document.getElementById('at')!;
  el.innerHTML = '';
  api = new alphaTab.AlphaTabApi(el, {
    core: { fontDirectory: '/font/', smuflFontSources: FONT_SOURCES, useWorkers: true, enableLazyLoading: lazy, includeNoteBounds: noteBounds, logLevel: alphaTab.LogLevel.Warning },
    display: { layoutMode: layout === 'horizontal' ? alphaTab.LayoutMode.Horizontal : alphaTab.LayoutMode.Page, staveProfile: alphaTab.StaveProfile.Default },
    player: { playerMode: alphaTab.PlayerMode.Disabled },
  } as alphaTab.json.SettingsJson);
}

/** Change one fret in written bar `bar` of track 0 (first beat with notes). */
function editFret(bar: number, k: number) {
  let seen = 0;
  for (const sec of song.sections)
    for (const b of sec.bars) {
      if (seen++ !== bar) continue;
      const beats = b.tracks?.[song.tracks[0].id]?.beats;
      const beat = beats?.find((x) => x.notes?.length);
      if (beat?.notes) beat.notes[0].f = (k % 5) + 1;
      return;
    }
}

function parse(tex: string): alphaTab.model.Score {
  const imp = new alphaTab.importer.AlphaTexImporter();
  imp.initFromString(tex, api.settings);
  return imp.readScore();
}

const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { median: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), max: +s.at(-1)!.toFixed(1) };
};

async function run(opts: { bars: number; layout: 'page' | 'horizontal'; lazy: boolean; allTracks: boolean; n: number }) {
  create(opts.layout, opts.lazy, true);
  song = makeSong(opts.bars);
  tracks = opts.allTracks ? song.tracks.map((_, i) => i) : [0];
  let w = waitRender();
  api.tex(toAlphaTex(song).tex, tracks);
  const initial = await w;
  const editBar = Math.floor(opts.bars / 2);
  const full: number[] = [], inc: number[] = [], conv: number[] = [], parseT: number[] = [];
  for (let k = 0; k < opts.n; k++) {
    editFret(editBar, k);
    let t = performance.now();
    const tex = toAlphaTex(song).tex;
    conv.push(performance.now() - t);
    t = performance.now();
    const score = parse(tex);
    parseT.push(performance.now() - t);
    w = waitRender();
    api.renderScore(score, tracks, { firstChangedMasterBar: editBar, reuseViewport: true });
    inc.push(await w);
  }
  for (let k = 0; k < Math.min(opts.n, 8); k++) {
    editFret(editBar, k + 1);
    const t = performance.now();
    w = waitRender();
    api.tex(toAlphaTex(song).tex, tracks);
    await w;
    full.push(performance.now() - t);
  }
  return { ...opts, initial: +initial.toFixed(1), convert: stats(conv), parse: stats(parseT), incremental: stats(inc), fullTex: stats(full) };
}

/** Caret probe: for every note in the first bars, compare the note's bounds y with the bar's bounds. */
function caretProbe() {
  const lookup = api.boundsLookup!;
  const rows: { system: number; string: number; fromBarBottom: number; fromBarTop: number; barH: number }[] = [];
  lookup.staffSystems.forEach((sys, si) => {
    for (const mb of sys.bars)
      for (const bb of mb.bars)
        for (const beat of bb.beats)
          for (const nb of beat.notes ?? []) {
            const y = nb.noteHeadBounds.y + nb.noteHeadBounds.h / 2;
            rows.push({ system: si, string: nb.note.string, fromBarBottom: +(bb.realBounds.y + bb.realBounds.h - y).toFixed(1), fromBarTop: +(y - bb.realBounds.y).toFixed(1), barH: +bb.realBounds.h.toFixed(1) });
          }
  });
  return rows;
}

/** Click-to-caret: map a point to {masterBar, beatIndex, string} and place the overlay.
 * The tab bar's realBounds run exactly from the top string line to the bottom one (measured),
 * so string y = top + i * h / (strings - 1) with no calibration. */
function caretAt(x: number, y: number) {
  const lookup = api.boundsLookup!;
  const beat = lookup.getBeatAtPos(x, y);
  if (!beat) return null;
  const bb = lookup.findBeat(beat)!;
  const bar = bb.barBounds.realBounds;
  const strings = beat.voice.bar.staff.tuning.length;
  const gap = bar.h / (strings - 1);
  const row = Math.max(0, Math.min(strings - 1, Math.round((y - bar.y) / gap)));
  const songString = row + 1; // Song JSON: 1 = top line = highest string
  const caret = document.getElementById('caret')!;
  Object.assign(caret.style, { left: `${bb.realBounds.x}px`, top: `${bar.y + row * gap - 9}px`, width: `${Math.max(bb.realBounds.w, 18)}px`, height: '18px' });
  return { masterBar: beat.voice.bar.masterBar.index, beatIndex: beat.index, track: beat.voice.bar.staff.track.index, songString, alphaTabString: strings - row };
}

/** Hit-test every rendered note at its centre and at +-0.4 string gaps; count mismatches. */
function clickTest() {
  const lookup = api.boundsLookup!;
  let ok = 0, bad = 0, src = 0, srcBad = 0;
  const fails: unknown[] = [];
  for (const sys of lookup.staffSystems)
    for (const mb of sys.bars)
      for (const bb of mb.bars)
        for (const beat of bb.beats)
          for (const nb of beat.notes ?? []) {
            const cx = nb.noteHeadBounds.x + nb.noteHeadBounds.w / 2, cy = nb.noteHeadBounds.y + nb.noteHeadBounds.h / 2;
            const gap = bb.realBounds.h / (beat.beat.voice.bar.staff.tuning.length - 1);
            for (const dy of [0, -0.4 * gap, 0.4 * gap]) {
              const r = caretAt(cx, cy + dy);
              if (r && r.alphaTabString === nb.note.string && r.beatIndex === beat.beat.index && r.masterBar === beat.beat.voice.bar.masterBar.index) ok++;
              else { bad++; if (fails.length < 5) fails.push({ want: [nb.note.string, beat.beat.index], got: r }); }
            }
            // Source map: the authored beat must hold a note on this string with this fret.
            const m = sourceOf(beat.beat.voice.bar.masterBar.index, beat.beat.index);
            src++;
            const authored = m.beat && JSON.parse(JSON.stringify(get(song, m.beat.path)));
            const s = beat.beat.voice.bar.staff.tuning.length - nb.note.string + 1;
            if (!authored?.notes?.some((n: { s: number; f: number | string }) => n.s === s && (n.f === nb.note.fret || (n.f === 'x' && nb.note.isDead)))) srcBad++;
          }
  return { ok, bad, fails, src, srcBad };
}

function get(doc: unknown, ptr: string): unknown {
  let cur = doc as Record<string, unknown>;
  for (const k of ptr.slice(1).split('/')) cur = cur[k] as Record<string, unknown>;
  return cur;
}

/** Map an alphaTab beat back to the authored Song JSON beat via the converter's source map. */
function sourceOf(masterBar: number, beatIndex: number, track = 0) {
  const { sourceMap } = toAlphaTex(song);
  const tid = song.tracks[track].id;
  return { bar: sourceMap.bars[masterBar], beat: sourceMap.beats[tid]?.[masterBar]?.[beatIndex] ?? null };
}

async function show(bars: number, layout: 'page' | 'horizontal') {
  create(layout, false, true);
  song = makeSong(bars);
  const w = waitRender();
  api.tex(toAlphaTex(song).tex, [0]);
  await w;
}

/** Edit a bar's fret, then re-render either incrementally (hints) or fully (tex). */
async function editRender(bar: number, fret: number, mode: 'hints' | 'tex') {
  let seen = 0;
  for (const sec of song.sections) for (const b of sec.bars) if (seen++ === bar) {
    const beat = b.tracks?.[song.tracks[0].id]?.beats?.find((x) => x.notes?.length);
    if (beat?.notes) beat.notes[0].f = fret;
  }
  const w = waitRender();
  const tex = toAlphaTex(song).tex;
  if (mode === 'tex') api.tex(tex, [0]);
  else api.renderScore(parse(tex), [0], { firstChangedMasterBar: bar, reuseViewport: true });
  await w;
}

(window as unknown as { bench: unknown }).bench = { editRender, run, caretProbe, caretAt, sourceOf, show, clickTest };
