#!/usr/bin/env bun
// Song-quality eval, step 2: score every run of one or more labels from run.ts and print a comparison.
//
//   bun packages/mcp-server/eval/score.ts baseline [after ...] [--detail]
//
// Scores are heuristics, not taste. Each says what a careful human transcriber would check first:
// does it match the request, is it playable, does the band lock together, are the labels true.

import {
  expand,
  GUITAR_TUNINGS,
  parsePitch,
  type ExpandedBeat,
  type Song,
  type Track,
  validate,
  analyzeHarmony,
  trackPitches,
  DEFAULT_INSTRUMENT,
  BASS_TUNINGS,
} from '@fretline/song-core';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Case } from './run.ts';
import { seedSong } from './seed.ts';

const here = import.meta.dir;
const cases: Case[] = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8'));
const args = process.argv.slice(2);
const detail = args.includes('--detail');
const labels = args.filter((a) => !a.startsWith('--'));

// ── Music helpers ─────────────────────────────────────────────────────────────

const PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function rootPc(name: string): number | null {
  const m = /^([A-G])([#b]?)/.exec(name.trim());
  if (!m) return null;
  return (PC[m[1]!]! + (m[2] === '#' ? 1 : m[2] === 'b' ? 11 : 0)) % 12;
}

/** Intervals (semitones above the root) a chord symbol implies, best effort. */
function chordTones(sym: string): { root: number; bass: number; tones: Set<number> } | null {
  const [main, slash] = sym.split('/');
  const root = rootPc(main!);
  if (root === null) return null;
  const q = main!.replace(/^[A-G][#b]?/, '');
  const iv = new Set<number>([0, 7]);
  if (/^5/.test(q)) {
    /* power chord */
  } else if (/^(m(?!aj)|min|-)/.test(q)) iv.add(3);
  else if (/^(dim|°)/.test(q)) {
    iv.add(3).add(6);
    iv.delete(7);
  } else if (/^aug|\+/.test(q)) {
    iv.add(4).add(8);
    iv.delete(7);
  } else if (/sus2/.test(q)) iv.add(2);
  else if (/sus/.test(q)) iv.add(5);
  else iv.add(4);
  if (/maj7|M7|Δ/.test(q)) iv.add(11);
  else if (/7|9|11|13/.test(q)) iv.add(10);
  if (/dim7|°7/.test(q)) iv.add(9);
  if (/m7b5|ø/.test(q)) iv.add(6).add(10).add(3);
  if (/6/.test(q)) iv.add(9);
  if (/9/.test(q)) iv.add(2);
  if (/11/.test(q)) iv.add(5);
  if (/13/.test(q)) iv.add(9);
  if (/add9|add2/.test(q)) iv.add(2);
  if (/b5/.test(q)) iv.add(6);
  if (/#5/.test(q)) iv.add(8);
  if (/b9/.test(q)) iv.add(1);
  if (/#9/.test(q)) iv.add(3);
  if (/#11/.test(q)) iv.add(6);
  if (/b13/.test(q)) iv.add(8);
  const bass = slash ? (rootPc(slash) ?? root) : root;
  return { root, bass, tones: new Set([...iv].map((i) => (root + i) % 12)) };
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
/** Scale plus the usual "allowed" colour notes: blues b5, harmonic-minor 7, major's b7. */
function keyPcs(key: string): Set<number> | null {
  const r = rootPc(key);
  if (r === null) return null;
  const minor = /m(?!aj)/.test(key.replace(/^[A-G][#b]?/, ''));
  const iv = minor ? [...MINOR, 6, 11] : [...MAJOR, 10, 3];
  return new Set(iv.map((i) => (r + i) % 12));
}

function notePitches(track: Track, b: ExpandedBeat): number[] {
  if (track.kind === 'keys') return (b.pitches ?? []).map((p) => parsePitch(p)).filter((x): x is number => x !== null);
  if (!track.tuning) return [];
  const capo = track.capo ?? 0;
  return (b.notes ?? [])
    .filter((n) => typeof n.f === 'number')
    .map((n) => {
      const open = parsePitch(track.tuning![n.s - 1] ?? '');
      return open === null ? null : open + capo + (n.f as number);
    })
    .filter((x): x is number => x !== null);
}

const sounding = (b: ExpandedBeat) => !b.rest && (b.notes?.length ?? 0) + (b.drums?.length ?? 0) + (b.pitches?.length ?? 0) > 0;
const isOnset = (b: ExpandedBeat) => sounding(b) && !(b.notes?.length && b.notes.every((n) => n.tie));
const HANDS = new Set([
  'snare',
  'snareRim',
  'hhClosed',
  'hhOpen',
  'tomHigh',
  'tomMid',
  'tomLow',
  'tomFloor',
  'ride',
  'rideBell',
  'crash',
  'crash2',
  'china',
  'splash',
  'cowbell',
]);
const TIMEKEEPERS = new Set(['hhClosed', 'hhOpen', 'ride', 'rideBell', 'hhPedal', 'china', 'crash', 'cowbell']);
const ratio = (a: number, b: number) => (b ? a / b : NaN);

/** What a case expects; see cases.json. Ranges are inclusive [min, max]. */
interface Expect {
  tuning?: string;
  kinds?: string[];
  noKinds?: string[];
  techs?: string[];
  bends?: boolean;
  triplets?: boolean;
  bars?: [number, number];
  seconds?: [number, number];
  tempo?: [number, number];
  ts?: [number, number];
  tsChange?: boolean;
  instrument?: string[];
  sections?: number;
  chords?: boolean;
  keyRoot?: string;
  exercise?: boolean;
  startTempo?: [number, number];
  targetTempo?: [number, number];
  edit?: boolean;
  /** add_part case: the kind of the one track Claude adds; the seed's tracks must stay as they were. */
  addPart?: string;
}

/** JSON with object keys sorted, so two songs compare equal whatever order a writer put the keys in. */
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : x,
  );

/** A track's played beats without source pointers, to compare two versions of a song. */
function trackBeats(song: Song, id: string): string {
  return canonical(
    expand(song, { unrollRepeats: true }).bars.map((b) => (b.tracks[id]?.beats ?? []).map(({ src: _src, ...beat }) => beat)),
  );
}

/**
 * add_part: how often the new part's notes on the beat (tick multiple of a quarter) are tones of the
 * chord the seed song implies there (its labels, else analyze_harmony's inferred chords).
 */
function partFitsChord(song: Song, original: Song, id: string): number {
  const chords = analyzeHarmony(original).chords.filter((c) => c.tones.length);
  let n = 0;
  let fit = 0;
  for (const b of trackPitches(song, id)) {
    if (b.tick % 960) continue;
    const c = chords.find((x) => b.start >= x.start && b.start < x.start + x.units);
    if (!c) continue;
    for (const note of b.notes) {
      if (note.tie) continue;
      n++;
      if (c.tones.includes(((note.midi % 12) + 12) % 12)) fit++;
    }
  }
  return ratio(fit, n);
}

// ── Per-run scoring ───────────────────────────────────────────────────────────

interface Row {
  label: string;
  case: string;
  model: string;
  n: number;
  saved: boolean;
  cost: number;
  turns: number;
  invalidSubmits: number;
  warnings: string[];
  adherence: { pass: number; total: number; failed: string[] };
  m: Record<string, number>;
  notes: string[];
  judge?: Record<string, number>;
}

function readTranscript(file: string) {
  let cost = 0;
  let invalid = 0;
  let turns = 0;
  const calls: string[] = [];
  let finalText = '';
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const o = JSON.parse(line);
    if (o.type === 'result') {
      cost = o.total_cost_usd ?? 0;
      turns = o.num_turns ?? 0;
      finalText = o.result ?? '';
    }
    if (o.type === 'assistant')
      for (const c of o.message.content) if (c.type === 'tool_use') calls.push(String(c.name).replace('mcp__fretline__', ''));
    if (o.type === 'user')
      for (const c of o.message.content ?? []) {
        if (c?.type !== 'tool_result') continue;
        const t = typeof c.content === 'string' ? c.content : (c.content ?? []).map((x: { text?: string }) => x.text ?? '').join('');
        if (/E_INVALID|"ok":false|Invalid:/.test(t)) invalid++;
      }
  }
  return { cost, invalid, turns, calls, finalText };
}

function latestSong(home: string): Song | null {
  const lib = join(home, 'library');
  if (!existsSync(lib)) return null;
  let best: { t: string; song: Song } | null = null;
  for (const id of readdirSync(lib)) {
    const f = join(lib, id, 'song.json');
    if (!existsSync(f)) continue;
    const song = JSON.parse(readFileSync(f, 'utf8')) as Song;
    const t = String(song.meta?.updatedAt ?? '');
    if (!best || t > best.t) best = { t, song };
  }
  return best?.song ?? null;
}

function scoreSong(song: Song, c: Case, original: Song | null) {
  const e = c.expect as Expect;
  const v = validate(song);
  const warnings = v.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code);
  const played = expand(song, { unrollRepeats: true });
  const tracks = new Map(song.tracks.map((t) => [t.id, t]));
  const byKind = (k: string) => song.tracks.filter((t) => t.kind === k);
  const fails: string[] = [];
  let total = 0;
  const check = (name: string, ok: boolean) => {
    total++;
    if (!ok) fails.push(name);
  };

  // Collect beats with their position inside the played bar.
  type Pos = { bar: number; at: number; beat: ExpandedBeat; track: Track };
  const all: Pos[] = [];
  for (const bar of played.bars)
    for (const [tid, tb] of Object.entries(bar.tracks)) {
      let at = 0;
      for (const b of tb.beats) {
        all.push({ bar: bar.index, at, beat: b, track: tracks.get(tid)! });
        at += b.units;
      }
    }
  const allTechs = new Set<string>();
  let bends = 0;
  let tuplets = 0;
  for (const p of all) {
    for (const n of p.beat.notes ?? []) {
      n.tech?.forEach((t) => allTechs.add(t));
      if (n.bend) bends++;
      if (n.f === 'x') allTechs.add('x');
    }
    if (p.beat.tuplet) tuplets++;
  }

  // ── Adherence ──
  const guitars = byKind('guitar');
  if (e.tuning) {
    const want = GUITAR_TUNINGS[e.tuning];
    check(
      `tuning ${e.tuning}`,
      guitars.length === 0 || guitars.every((g) => JSON.stringify(g.tuning) === JSON.stringify(want) || sameTuning(g.tuning!, want!)),
    );
  }
  for (const k of e.kinds ?? []) check(`has ${k}`, byKind(k).length > 0);
  for (const k of e.noKinds ?? []) check(`no ${k}`, byKind(k).length === 0);
  for (const t of e.techs ?? []) check(`uses ${t}`, allTechs.has(t));
  if (e.bends) check('uses bends', bends > 0);
  if (e.triplets) check('uses triplets', tuplets > 0);
  if (e.bars)
    check(`bars ${e.bars.join('-')} (got ${played.bars.length})`, played.bars.length >= e.bars[0] && played.bars.length <= e.bars[1]);
  if (e.seconds)
    check(
      `seconds ${e.seconds.join('-')} (got ${Math.round(played.totalSeconds)})`,
      played.totalSeconds >= e.seconds[0] && played.totalSeconds <= e.seconds[1],
    );
  if (e.tempo) check(`tempo ${e.tempo.join('-')} (got ${song.tempo})`, song.tempo >= e.tempo[0] && song.tempo <= e.tempo[1]);
  if (e.ts)
    check(
      `time ${e.ts.join('/')}`,
      played.bars.some((b) => b.timeSignature[0] === e.ts![0] && b.timeSignature[1] === e.ts![1]),
    );
  if (e.tsChange) check('meter change', new Set(played.bars.map((b) => b.timeSignature.join('/'))).size > 1);
  if (e.instrument)
    check(
      `instrument ${e.instrument.join('|')} (got ${guitars.map((g) => g.instrument ?? `default ${DEFAULT_INSTRUMENT.guitar}`).join(',')})`,
      guitars.every((g) => e.instrument!.includes(g.instrument ?? DEFAULT_INSTRUMENT.guitar)),
    );
  if (e.sections) check(`≥${e.sections} sections`, song.sections.length >= e.sections);
  if (e.chords)
    check(
      'chord symbols',
      all.some((p) => p.beat.chord),
    );
  if (e.keyRoot) check(`key ${e.keyRoot}`, !!song.key && rootPc(song.key) === rootPc(e.keyRoot));
  if (e.exercise) {
    check('practice tempos', !!song.meta.practice?.startTempo && !!song.meta.practice?.targetTempo);
    check('exercise tag', !!song.meta.tags?.includes('exercise'));
  }
  if (e.startTempo) {
    const s = song.meta.practice?.startTempo ?? 0;
    check(`startTempo ${e.startTempo.join('-')} (got ${s})`, s >= e.startTempo[0] && s <= e.startTempo[1]);
  }
  if (e.targetTempo) {
    const s = song.meta.practice?.targetTempo ?? 0;
    check(`targetTempo ${e.targetTempo.join('-')} (got ${s})`, s >= e.targetTempo[0] && s <= e.targetTempo[1]);
  }
  if (e.edit && original) {
    const kept = original.sections.every((os) => Bun.deepEquals(song.sections.find((s) => s.id === os.id)?.bars, os.bars));
    check('original sections unchanged', kept);
    check('section added', song.sections.length > original.sections.length);
    const arr = song.arrangement ?? song.sections.map((s) => s.id);
    check(
      'new section in arrangement',
      song.sections.filter((s) => !original.sections.some((o) => o.id === s.id)).every((s) => arr.includes(s.id)),
    );
  }
  let added: Track | undefined;
  if (e.addPart && original) {
    const fresh = song.tracks.filter((t) => !original.tracks.some((o) => o.id === t.id));
    added = fresh[0];
    check(`one new track (got ${fresh.length})`, fresh.length === 1);
    check(`new track is ${e.addPart} (got ${added?.kind})`, added?.kind === e.addPart);
    check(
      'original tracks unchanged',
      original.tracks.every((o) => song.tracks.some((t) => t.id === o.id) && trackBeats(song, o.id) === trackBeats(original, o.id)),
    );
    check('tempo unchanged', song.tempo === original.tempo);
    const before = expand(original, { unrollRepeats: true }).bars.length;
    check(`bar count unchanged (${before} → ${played.bars.length})`, played.bars.length === before);
    if (added) {
      const id = added.id;
      const plays = played.bars.filter((b) => b.tracks[id]?.beats.some((x) => !x.rest)).length;
      check(`new part plays in ≥75 % of bars (${plays}/${played.bars.length})`, plays >= 0.75 * played.bars.length);
    }
  } else {
    // The user's own song in an add_part case; these are for songs Claude writes.
    check(
      'guitar instrument set explicitly',
      guitars.every((g) => !!g.instrument),
    );
    check('key set', !!song.key);
  }

  // ── Musical heuristics ──
  const m: Record<string, number> = {};
  const notes: string[] = [];
  const at = new Map<string, Pos[]>();
  for (const p of all) {
    const k = `${p.bar}:${p.at}`;
    if (!at.has(k)) at.set(k, []);
    at.get(k)!.push(p);
  }

  if (added && original && added.kind !== 'drums') m.partFitsChord = partFitsChord(song, original, added.id);

  // Kick ↔ bass lock: share of kick hits where the bass also starts a note.
  let kicks = 0;
  let kicksWithBass = 0;
  let gtrOnsets = 0;
  let gtrWithKick = 0;
  // Bass ↔ harmony: at shared onsets, is the bass note the lowest harmony note's pitch class, and below it?
  let shared = 0;
  let bassIsRoot = 0;
  let bassBelow = 0;
  // Bass ↔ chord symbol in force.
  let bassVsChord = 0;
  let bassFitsChord = 0;
  for (const group of at.values()) {
    const drum = group.find((p) => p.track.kind === 'drums' && isOnset(p.beat));
    const bass = group.find((p) => p.track.kind === 'bass' && isOnset(p.beat));
    const harm = group.filter((p) => (p.track.kind === 'guitar' || p.track.kind === 'keys') && isOnset(p.beat));
    const gtr = group.find((p) => p.track.kind === 'guitar' && isOnset(p.beat));
    if (gtr && byKind('drums').length && played.bars[gtr.bar]!.tracks[byKind('drums')[0]!.id]) {
      gtrOnsets++;
      if (drum?.beat.drums?.includes('kick')) gtrWithKick++;
    }
    if (drum?.beat.drums?.includes('kick') && byKind('bass').length) {
      kicks++;
      if (bass) kicksWithBass++;
    }
    if (bass) {
      const bp = notePitches(bass.track, bass.beat);
      const hp = harm.flatMap((h) => notePitches(h.track, h.beat));
      if (bp.length && hp.length >= 2) {
        shared++;
        const lo = Math.min(...hp);
        if (((bp[0]! % 12) + 12) % 12 === lo % 12) bassIsRoot++;
        if (Math.min(...bp) <= lo) bassBelow++;
      }
    }
  }
  // Chord symbols: do the notes under them agree? And does the bass fit the chord in force?
  let chordBeats = 0;
  let chordRight = 0;
  const chordAt: { bar: number; at: number; sym: string }[] = [];
  for (const p of all) {
    if (!p.beat.chord || p.beat.src.copy > 0) continue;
    chordAt.push({ bar: p.bar, at: p.at, sym: p.beat.chord });
    const ct = chordTones(p.beat.chord);
    const ps = notePitches(p.track, p.beat);
    if (!ct || ps.length < 2) continue;
    chordBeats++;
    const pcs = ps.map((x) => x % 12);
    const lowest = Math.min(...ps) % 12;
    const allIn = pcs.every((x) => ct.tones.has(x));
    const rootOk = p.track.kind === 'keys' ? pcs.includes(ct.root) : lowest === ct.bass || pcs.includes(ct.root);
    if (allIn && rootOk) chordRight++;
    else if (notes.length < 6) notes.push(`chord ${p.beat.chord} vs notes ${ps.map(pcName).join(' ')} (bar ${p.bar + 1})`);
  }
  if (chordAt.length)
    for (const p of all) {
      if (p.track.kind !== 'bass' || !isOnset(p.beat)) continue;
      const cur = [...chordAt].reverse().find((c) => c.bar < p.bar || (c.bar === p.bar && c.at <= p.at));
      const ct = cur && chordTones(cur.sym);
      if (!ct || p.bar - cur.bar > 4) continue;
      const bp = notePitches(p.track, p.beat);
      if (!bp.length) continue;
      bassVsChord++;
      if (ct.tones.has(bp[0]! % 12) || bp[0]! % 12 === ct.bass) bassFitsChord++;
    }
  // Key fit.
  const kp = song.key ? keyPcs(song.key) : null;
  let pitched = 0;
  let inKey = 0;
  if (kp)
    for (const p of all) {
      if (p.track.kind === 'drums' || !isOnset(p.beat)) continue;
      for (const x of notePitches(p.track, p.beat)) {
        pitched++;
        if (kp.has(x % 12)) inKey++;
      }
    }
  // Drums.
  let drumBars = 0;
  let backbeatBars = 0;
  let timekeptBars = 0;
  let handOverload = 0;
  let hhClash = 0;
  let sectionStarts = 0;
  let crashedStarts = 0;
  const q = played.bars[0] ? played.bars[0].units / played.bars[0].timeSignature[0] : 1;
  for (const bar of played.bars) {
    const d = byKind('drums')
      .map((t) => bar.tracks[t.id])
      .find(Boolean);
    if (!d) continue;
    drumBars++;
    let pos = 0;
    let backbeat = false;
    let timekept = 0;
    let first: string[] = [];
    for (const b of d.beats) {
      const pcs = b.drums ?? [];
      if (pos === 0) first = pcs;
      if (pcs.some((x) => x === 'snare' || x === 'snareRim') && pos > 0) backbeat = true;
      if (pcs.some((x) => TIMEKEEPERS.has(x))) timekept++;
      if (b.src.copy === 0) {
        if (pcs.filter((x) => HANDS.has(x)).length > 2) handOverload++;
        if (pcs.includes('hhOpen') && pcs.includes('hhClosed')) hhClash++;
        if (pcs.includes('hhPedal') && (pcs.includes('hhOpen') || pcs.includes('hhClosed'))) hhClash++;
      }
      pos += b.units;
    }
    if (backbeat) backbeatBars++;
    if (timekept >= 2) timekeptBars++;
    if (bar.sectionStart && bar.pass === 0) {
      sectionStarts++;
      if (first.some((x) => x.startsWith('crash') || x === 'china' || x === 'splash')) crashedStarts++;
    }
  }
  void q;
  // Guitar under distortion: dense chords get muddy.
  let distChords = 0;
  let distBeats = 0;
  for (const p of all) {
    if (p.track.kind !== 'guitar' || p.beat.src.copy > 0) continue;
    const inst = p.track.instrument ?? DEFAULT_INSTRUMENT.guitar;
    if (inst !== 'distortion_guitar') continue;
    const ps = notePitches(p.track, p.beat);
    if (ps.length < 2) continue;
    distBeats++;
    const ivs = new Set(ps.map((x) => (x - Math.min(...ps)) % 12));
    if (ivs.has(3) || ivs.has(4) || ps.length >= 4) distChords++;
  }
  // Melody: share of guitar bars whose top line has at least 3 different pitches.
  let melodicBars = 0;
  let gtrBars = 0;
  for (const bar of played.bars)
    for (const g of guitars) {
      const tb = bar.tracks[g.id];
      if (!tb) continue;
      const tops = new Set<number>();
      for (const b of tb.beats) {
        const ps = isOnset(b) ? notePitches(g, b) : [];
        if (ps.length) tops.add(Math.max(...ps));
      }
      if (!tops.size) continue;
      gtrBars++;
      if (tops.size >= 3) melodicBars++;
    }
  // Chorus lift: onsets per bar (all tracks) in chorus-named sections vs verse-named ones.
  const density = (re: RegExp) => {
    let on = 0;
    let n = 0;
    for (const bar of played.bars) {
      if (!re.test(bar.sectionName) && !re.test(bar.sectionId)) continue;
      n++;
      for (const tb of Object.values(bar.tracks))
        for (const b of tb.beats) if (isOnset(b)) on += (b.notes?.length ?? 0) + (b.drums?.length ?? 0) + (b.pitches?.length ?? 0);
    }
    return n ? on / n : NaN;
  };
  const verseD = density(/verse/i);
  const chorusD = density(/chorus/i);
  // Variety: distinct guitar/keys/bass bar contents over played bars.
  const lead =
    song.tracks.find((t) => t.role === 'lead') ??
    song.tracks.find((t) => t.kind === 'guitar') ??
    song.tracks.find((t) => t.kind !== 'drums');
  let distinct = 0;
  let leadBars = 0;
  if (lead) {
    const seen = new Set<string>();
    for (const bar of played.bars) {
      const tb = bar.tracks[lead.id];
      if (!tb) continue;
      leadBars++;
      seen.add(JSON.stringify(tb.beats.map((b) => [b.units, b.notes, b.pitches, b.rest])));
    }
    distinct = seen.size;
  }
  // Ending: last bar's last sounding beat on any pitched track lasts ≥ a quarter, or rings.
  const last = played.bars[played.bars.length - 1];
  let endsClean = 0;
  if (last) {
    for (const [tid, tb] of Object.entries(last.tracks)) {
      if (tracks.get(tid)!.kind === 'drums') continue;
      const lastSound = [...tb.beats].reverse().find(sounding);
      if (lastSound && (lastSound.units >= q || lastSound.notes?.some((n) => n.tech?.includes('lr')))) endsClean = 1;
    }
  }
  // Ties & bass register.
  const basses = byKind('bass');
  let bassTuningOk = 1;
  for (const b of basses) {
    const g = guitars[0];
    if (!g?.tuning || !b.tuning) continue;
    const gLow = parsePitch(g.tuning[g.tuning.length - 1]!)!;
    const bLow = parsePitch(b.tuning[b.tuning.length - 1]!)!;
    if (bLow % 12 !== gLow % 12 && Object.values(BASS_TUNINGS).every((t) => JSON.stringify(t) !== JSON.stringify(b.tuning)))
      bassTuningOk = 0;
    if (bLow > gLow - 12 + 2) bassTuningOk = 0;
  }

  Object.assign(m, {
    kickBass: ratio(kicksWithBass, kicks),
    guitarOnKick: ratio(gtrWithKick, gtrOnsets),
    bassRoot: ratio(bassIsRoot, shared),
    bassBelow: ratio(bassBelow, shared),
    chordLabels: ratio(chordRight, chordBeats),
    bassFitsChord: ratio(bassFitsChord, bassVsChord),
    inKey: ratio(inKey, pitched),
    backbeat: ratio(backbeatBars, drumBars),
    timekeeping: ratio(timekeptBars, drumBars),
    crashStarts: ratio(crashedStarts, sectionStarts),
    handOverload,
    hhClash,
    muddyDist: ratio(distChords, distBeats),
    variety: ratio(distinct, leadBars),
    melodicBars: ratio(melodicBars, gtrBars),
    chorusLift: Number.isNaN(verseD) || Number.isNaN(chorusD) ? NaN : chorusD / verseD,
    endsClean,
    bassTuning: basses.length && guitars.length ? bassTuningOk : NaN,
    bars: played.bars.length,
  });
  return { warnings, adherence: { pass: total - fails.length, total, failed: fails }, m, notes };
}

const pcName = (x: number) => ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][x % 12]! + (Math.floor(x / 12) - 1);
function sameTuning(a: string[], b: string[]) {
  return a.length === b.length && a.every((p, i) => parsePitch(p) === parsePitch(b[i]!));
}

function scoreRun(label: string, dir: string): Row {
  const run = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'));
  const c = cases.find((x) => x.id === run.case)!;
  const t = readTranscript(join(dir, 'transcript.jsonl'));
  // critic.ts runs: add the critique and the revise pass.
  if (existsSync(join(dir, 'transcript-revise.jsonl'))) {
    const r = readTranscript(join(dir, 'transcript-revise.jsonl'));
    t.cost += r.cost;
    t.invalid += r.invalid;
  }
  if (existsSync(join(dir, 'critique.json'))) t.cost += JSON.parse(readFileSync(join(dir, 'critique.json'), 'utf8')).cost ?? 0;
  const song = latestSong(join(dir, 'home'));
  const original = seedSong(c);
  const edited = !c.seed || (song && (song.meta.revision ?? 1) > 1);
  const base: Row = {
    label,
    case: run.case,
    model: run.model,
    n: run.n,
    saved: !!song && !!edited,
    cost: t.cost,
    turns: t.turns,
    invalidSubmits: t.invalid,
    warnings: [],
    adherence: { pass: 0, total: 1, failed: ['no song saved'] },
    m: {},
    notes: [],
  };
  if (!song || !edited) return base;
  const jf = join(dir, 'judge.json');
  const judge = existsSync(jf) ? JSON.parse(readFileSync(jf, 'utf8')) : undefined;
  return { ...base, ...scoreSong(song, c, original), ...(judge ? { judge } : {}) };
}

// ── Report ────────────────────────────────────────────────────────────────────

const rows: Row[] = [];
for (const label of labels) {
  const root = join(here, 'out', label);
  for (const d of readdirSync(root).sort()) if (existsSync(join(root, d, 'run.json'))) rows.push(scoreRun(label, join(root, d)));
}

const fmt = (x: number) => (Number.isNaN(x) ? '  - ' : x.toFixed(2));
const mean = (xs: number[]) => {
  const ys = xs.filter((x) => !Number.isNaN(x));
  return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : NaN;
};
const METRICS = [
  'guitarOnKick',
  'kickBass',
  'bassRoot',
  'bassBelow',
  'chordLabels',
  'bassFitsChord',
  'inKey',
  'backbeat',
  'timekeeping',
  'crashStarts',
  'handOverload',
  'hhClash',
  'muddyDist',
  'variety',
  'melodicBars',
  'chorusLift',
  'endsClean',
  'bassTuning',
  'partFitsChord',
];

if (detail)
  for (const r of rows) {
    console.log(
      `\n## ${r.label} ${r.case} ${r.model} #${r.n}: saved ${r.saved}, $${r.cost.toFixed(2)}, ${r.turns} turns, ${r.invalidSubmits} invalid submits`,
    );
    console.log(
      `adherence ${r.adherence.pass}/${r.adherence.total}${r.adherence.failed.length ? ` failed: ${r.adherence.failed.join('; ')}` : ''}`,
    );
    if (r.warnings.length) console.log(`warnings: ${r.warnings.join(' ')}`);
    console.log(METRICS.map((k) => `${k} ${fmt(r.m[k] ?? NaN)}`).join(' | '));
    for (const n of r.notes) console.log(`  ${n}`);
  }

const groups = new Map<string, Row[]>();
for (const r of rows) {
  const k = `${r.label} ${r.model}`;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k)!.push(r);
}
console.log('\n| metric | ' + [...groups.keys()].join(' | ') + ' |');
console.log('|---|' + [...groups.keys()].map(() => '---:').join('|') + '|');
const line = (name: string, f: (rs: Row[]) => string) => console.log(`| ${name} | ${[...groups.values()].map(f).join(' | ')} |`);
line('runs', (rs) => String(rs.length));
line('saved', (rs) => `${rs.filter((r) => r.saved).length}/${rs.length}`);
line('adherence', (rs) => {
  const p = rs.reduce((a, r) => a + r.adherence.pass, 0);
  const t = rs.reduce((a, r) => a + r.adherence.total, 0);
  return `${((100 * p) / t).toFixed(0)} % (${p}/${t})`;
});
line('invalid submits / run', (rs) => fmt(mean(rs.map((r) => r.invalidSubmits))));
line('warnings / run', (rs) => fmt(mean(rs.map((r) => r.warnings.length))));
for (const k of METRICS) line(k, (rs) => fmt(mean(rs.filter((r) => r.saved).map((r) => r.m[k] ?? NaN))));
for (const k of ['fit', 'guitar', 'rhythm_section', 'playability', 'arrangement', 'overall'])
  line(`judge ${k}`, (rs) => fmt(mean(rs.filter((r) => r.judge).map((r) => Number(r.judge![k])))));
line('cost total $', (rs) => rs.reduce((a, r) => a + r.cost, 0).toFixed(2));
