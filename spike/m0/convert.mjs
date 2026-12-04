// M0 spike: quick Song JSON checker + alphaTex converter.
// Throwaway code. The real implementation lives in packages/song-core (M1).
//
// Usage: node convert.mjs songs/*.json
// Writes out/<name>.atex and prints diagnostics per song.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename } from 'node:path';
import * as alphaTab from '@coderline/alphatab';

const WHOLE = 3840;
const TUPLETS = new Set(['3,2', '5,4', '6,4', '7,4', '9,8']);
const DURATIONS = new Set([1, 2, 4, 8, 16, 32, 64]);

const GM = {
  clean_guitar: 27, overdrive_guitar: 29, distortion_guitar: 30, muted_guitar: 28,
  acoustic_guitar: 25, finger_bass: 33, pick_bass: 34, piano: 0, organ: 16, pad: 89, strings: 48,
};
const DEFAULT_INSTRUMENT = { guitar: 'distortion_guitar', bass: 'pick_bass', keys: 'piano' };

const DRUMS = {
  kick: 36, snare: 38, snareRim: 37, hhClosed: 42, hhOpen: 46, hhPedal: 44,
  tomHigh: 50, tomMid: 47, tomLow: 45, tomFloor: 43, ride: 51, rideBell: 53,
  crash: 49, crash2: 57, china: 52, splash: 55, cowbell: 56,
};

// Song JSON technique token -> alphaTex note effect
const TECH = {
  pm: 'pm', lr: 'lr', h: 'h', sl: 'sl', ss: 'ss',
  slideInBelow: 'sib', slideInAbove: 'sia', slideOutDown: 'sod', slideOutUp: 'sou',
  v: 'v', vw: 'vw', g: 'g', ac: 'ac', hac: 'hac', st: 'st',
  nh: 'nh', ah: 'ah', ph: 'ph', th: 'th', tap: 'tt',
};

const NOTE_NAMES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function midi(p) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(p);
  if (!m) return null;
  return 12 * (Number(m[3]) + 1) + NOTE_NAMES[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}

function beatTicks(b) {
  let t = WHOLE / b.d;
  if (b.dots === 1) t *= 1.5;
  if (b.dots === 2) t *= 1.75;
  if (b.tuplet) t = (t * b.tuplet[1]) / b.tuplet[0];
  return t;
}
const q = (ticks) => +(ticks / 960).toFixed(3);

function convert(song) {
  const diags = [];
  const err = (path, message) => diags.push({ severity: 'error', path, message });
  const warn = (path, message) => diags.push({ severity: 'warning', path, message });

  if (song.format !== 'fretline.song' || song.version !== 1) err('/format', 'format/version wrong');
  if (song.meta?.author === 'claude' && song.meta?.license !== 'original') err('/meta/license', 'Claude songs must be "original"');

  const tracks = song.tracks;
  const trackById = Object.fromEntries(tracks.map((t) => [t.id, t]));
  tracks.forEach((t, i) => {
    if ((t.kind === 'guitar' || t.kind === 'bass') && t.tuning) {
      const ms = t.tuning.map(midi);
      for (let k = 1; k < ms.length; k++)
        if (ms[k] > ms[k - 1]) warn(`/tracks/${i}/tuning`, `W100 tuning not descending (string ${k + 1} higher than string ${k})`);
    }
  });

  const sectionById = Object.fromEntries(song.sections.map((s, i) => [s.id, { s, i }]));
  const order = song.arrangement ?? song.sections.map((s) => s.id);

  // Expand to a flat list of bars (sections written out once per arrangement entry).
  let ts = song.timeSignature;
  let checkedSections = new Set();
  const bars = []; // { sectionName, first, last, repeat, ts, tempo, tsChanged, tracks: {id: beats[]} }
  let prevTs = null;
  for (const sid of order) {
    const entry = sectionById[sid];
    if (!entry) { err('/arrangement', `unknown section '${sid}'`); continue; }
    const { s, i: si } = entry;
    s.bars.forEach((bar, bi) => {
      if (bar.timeSignature) ts = bar.timeSignature;
      const barTicks = (ts[0] * WHOLE) / ts[1];
      const out = {
        section: bi === 0 ? s.name : null,
        roStart: bi === 0 && (s.repeat ?? 1) > 1,
        rcCount: bi === s.bars.length - 1 && (s.repeat ?? 1) > 1 ? s.repeat : 0,
        ts: !prevTs || prevTs[0] !== ts[0] || prevTs[1] !== ts[1] ? ts : null,
        tempo: bar.tempo ?? null,
        barTicks,
        tracks: {},
      };
      prevTs = ts;
      const check = !checkedSections.has(sid);
      for (const [tid, entryT] of Object.entries(bar.tracks ?? {})) {
        const p = `/sections/${si}/bars/${bi}/tracks/${tid}`;
        const tr = trackById[tid];
        if (!tr) { err(p, `E020 unknown track '${tid}'`); continue; }
        let beats, bp = `${p}/beats`;
        if (('beats' in entryT) === ('pattern' in entryT)) { err(p, 'E024 need exactly one of beats/pattern'); continue; }
        if (entryT.pattern) {
          const pat = song.patterns?.[entryT.pattern];
          if (!pat) { err(p, `E022 unknown pattern '${entryT.pattern}'`); continue; }
          if (pat.kind !== tr.kind) err(p, `E023 pattern kind ${pat.kind} on ${tr.kind} track`);
          beats = pat.beats; bp = `/patterns/${entryT.pattern}/beats`;
        } else beats = entryT.beats;
        const expanded = [];
        beats.forEach((b, k) => { for (let n = 0; n < (b.times ?? 1); n++) expanded.push({ ...b, chord: n === 0 ? b.chord : undefined, _src: `${bp}/${k}` }); });
        if (check) checkBeats(expanded, tr, barTicks, `${s.id} bar ${bi + 1} ${tid}`, bp, err, warn);
        out.tracks[tid] = expanded;
      }
      bars.push(out);
    });
    checkedSections.add(sid);
  }

  // Emit alphaTex.
  const lines = [];
  lines.push(`\\title "${esc(song.meta.title)}"`);
  if (song.meta.artist) lines.push(`\\artist "${esc(song.meta.artist)}"`);
  lines.push(`\\tempo ${song.tempo}`);
  tracks.forEach((t, ti) => {
    lines.push('');
    lines.push(`\\track "${esc(t.name)}"`);
    if (t.kind === 'drums') {
      lines.push(`\\instrument percussion`);
      for (const [name, n] of Object.entries(DRUMS)) lines.push(`\\articulation ${name} ${n}`);
    } else {
      lines.push(t.kind === 'keys' ? `\\staff {score}` : `\\staff {tabs}`);
      lines.push(`\\instrument ${GM[t.instrument ?? DEFAULT_INSTRUMENT[t.kind]]}`);
      if (t.tuning) lines.push(`\\tuning (${t.tuning.join(' ')})`);
      if (t.capo) lines.push(`\\capo ${t.capo}`);
    }
    for (const bar of bars) {
      const parts = [];
      if (ti === 0) {
        if (bar.ts) parts.push(`\\ts (${bar.ts[0]} ${bar.ts[1]})`);
        if (bar.tempo) parts.push(`\\tempo ${bar.tempo}`);
        if (bar.section) parts.push(`\\section "${esc(bar.section)}"`);
        if (bar.roStart) parts.push(`\\ro`);
        if (bar.rcCount) parts.push(`\\rc ${bar.rcCount}`);
      }
      const beats = bar.tracks[t.id];
      if (!beats) parts.push(...restsFor(bar.barTicks));
      else for (const b of beats) parts.push(emitBeat(b, t));
      lines.push(parts.join(' ') + ' |');
    }
  });
  return { tex: lines.join('\n'), diags, barCount: bars.length };
}

function checkBeats(beats, tr, barTicks, where, bp, err, warn) {
  let sum = 0;
  let tupletRun = 0;
  beats.forEach((b, k) => {
    const p = b._src;
    if (!DURATIONS.has(b.d)) err(p, `E012 bad duration ${b.d}`);
    if (b.tuplet) {
      if (!TUPLETS.has(b.tuplet.join(','))) err(p, `E012 bad tuplet ${b.tuplet}`);
      tupletRun++;
    } else if (tupletRun) {
      if (tupletRun % beats[k - 1].tuplet[0] !== 0) err(p, `E011 incomplete tuplet group in ${where}`);
      tupletRun = 0;
    }
    sum += beatTicks(b);
    const has = (b.notes?.length ?? 0) + (b.drums?.length ?? 0) + (b.pitches?.length ?? 0);
    if (b.rest && has) err(p, 'E036 rest with notes');
    if (!b.rest && !has) err(p, 'E037 empty beat');
    if (tr.kind === 'guitar' || tr.kind === 'bass') {
      if (b.drums || b.pitches) err(p, 'E034 wrong note kind');
      const strings = new Set();
      for (const n of b.notes ?? []) {
        if (n.s < 1 || n.s > tr.tuning.length) err(p, `E030 string ${n.s} out of range`);
        if (n.f !== 'x' && (n.f < 0 || n.f > (tr.frets ?? 24))) err(p, `E031 fret ${n.f} out of range`);
        if (strings.has(n.s)) err(p, `E032 two notes on string ${n.s}`);
        strings.add(n.s);
        for (const t of n.tech ?? []) if (!TECH[t]) err(p, `E040 unknown technique ${t}`);
      }
      const fretted = (b.notes ?? []).map((n) => n.f).filter((f) => typeof f === 'number' && f > 0);
      if (fretted.length && Math.max(...fretted) - Math.min(...fretted) > 5) warn(p, 'W101 stretch > 5 frets');
    }
    if (tr.kind === 'drums') {
      if (b.notes || b.pitches) err(p, 'E034 wrong note kind');
      for (const d of b.drums ?? []) if (!(d in DRUMS)) err(p, `E035 unknown drum ${d}`);
      if ((b.drums?.length ?? 0) > 4) warn(p, 'W108 > 4 drum pieces');
    }
    if (tr.kind === 'keys') {
      if (b.notes || b.drums) err(p, 'E034 wrong note kind');
      for (const x of b.pitches ?? []) if (midi(x) === null) err(p, `E033 bad pitch ${x}`);
    }
  });
  if (tupletRun && tupletRun % beats[beats.length - 1].tuplet[0] !== 0) err(bp, `E011 incomplete tuplet group in ${where}`);
  if (sum !== barTicks)
    err(bp, `E010 ${where} lasts ${q(sum)} quarter notes but the bar needs ${q(barTicks)}`);
}

function restsFor(ticks) {
  const out = [];
  for (const d of [1, 2, 4, 8, 16, 32, 64]) {
    const t = WHOLE / d;
    while (ticks >= t) { out.push(`r.${d}`); ticks -= t; }
  }
  return out;
}

function emitBeat(b, tr) {
  const props = [];
  if (b.dots === 1) props.push('d');
  if (b.dots === 2) props.push('dd');
  if (b.tuplet) props.push(`tu ${b.tuplet[0]}`);
  if (b.chord) props.push(`ch "${esc(b.chord)}"`);
  if (b.pick === 'down') props.push('sd');
  if (b.pick === 'up') props.push('su');
  if (b.tremolo) props.push(`tp ${b.tremolo}`);
  if (b.dynamic) props.push(`dy ${b.dynamic}`);
  if (b.text) props.push(`txt "${esc(b.text)}"`);
  const suffix = `.${b.d}` + (props.length ? `{${props.join(' ')}}` : '');

  let notes;
  if (b.rest) notes = ['r'];
  else if (tr.kind === 'drums') notes = b.drums;
  else if (tr.kind === 'keys') notes = b.pitches;
  else
    notes = b.notes.map((n) => {
      const fx = (n.tech ?? []).map((t) => TECH[t]);
      const fret = n.tie ? '-' : n.f;
      return `${fret}.${n.s}` + (fx.length ? `{${fx.join(' ')}}` : '');
    });
  return (notes.length === 1 ? notes[0] : `(${notes.join(' ')})`) + suffix;
}

const esc = (s) => String(s).replace(/"/g, '\\"');

// Stage 8: parse with alphaTab and compare its bar durations against ours.
function roundTrip(tex) {
  const imp = new alphaTab.importer.AlphaTexImporter();
  imp.initFromString(tex, new alphaTab.Settings());
  try {
    const score = imp.readScore();
    const problems = [];
    for (const t of score.tracks)
      for (const bar of t.staves[0].bars) {
        const expected = bar.masterBar.calculateDuration();
        const actual = bar.voices[0].beats.reduce((a, b) => a + b.playbackDuration, 0);
        if (expected !== actual) problems.push(`track '${t.name}' bar ${bar.index + 1}: alphaTab sees ${actual} ticks, expected ${expected}`);
      }
    return { ok: problems.length === 0, problems, bars: score.masterBars.length };
  } catch (e) {
    const items = [
      ...(e.cause?.lexerDiagnostics?.items ?? []),
      ...(e.cause?.parserDiagnostics?.items ?? []),
      ...(e.cause?.semanticDiagnostics?.items ?? []),
    ].filter((d) => d.severity === 2);
    return { ok: false, problems: items.map((d) => `AT${d.code} line ${d.start.line}:${d.start.col} ${d.message}`) };
  }
}

mkdirSync('out', { recursive: true });
let failed = 0;
for (const file of process.argv.slice(2)) {
  const song = JSON.parse(readFileSync(file, 'utf8'));
  const { tex, diags, barCount } = convert(song);
  const name = basename(file, '.json');
  writeFileSync(`out/${name}.atex`, tex);
  const errors = diags.filter((d) => d.severity === 'error');
  const rt = errors.length ? { ok: false, problems: ['skipped (validation errors)'] } : roundTrip(tex);
  const status = errors.length === 0 && rt.ok ? 'OK ' : 'FAIL';
  if (status !== 'OK ') failed++;
  console.log(`${status} ${name}: ${barCount} bars, ${errors.length} errors, ${diags.length - errors.length} warnings, alphaTab ${rt.ok ? `parsed ${rt.bars} bars` : 'FAILED'}`);
  for (const d of diags) console.log(`     ${d.severity} ${d.path}: ${d.message}`);
  for (const p of rt.problems) console.log(`     alphaTab: ${p}`);
}
process.exit(failed ? 1 : 0);
