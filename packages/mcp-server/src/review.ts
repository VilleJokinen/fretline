// review_song: shows Claude its own song the way a listener and a guitar teacher would check it, so it
// can fix musical problems before (or after) saving. Validation says whether a song is correct; this
// says whether it is any good. Every flag here comes from a fault the song-quality eval's blind judge
// kept finding (packages/mcp-server/eval).
//
// Output: per written bar, a step grid per track (x onset, - sustain, . silence; drums split into
// kick / snare / hats / toms) with the guitar's top line and the bass notes as pitch names, then
// per-section facts and a list of flags with bar references.

import {
  type ExpandedBar,
  type ExpandedBeat,
  expand,
  parseChordSymbol,
  parsePitch,
  pitchName,
  type Song,
  type Track,
  UNITS_PER_QUARTER,
} from '@fretline/song-core';

export interface ReviewFlag {
  kind: string;
  message: string;
}

export interface Review {
  text: string;
  flags: ReviewFlag[];
}

const CYMBALS = new Set(['crash', 'crash2', 'china', 'splash']);
const HATS = new Set(['hhClosed', 'hhOpen', 'hhPedal', 'ride', 'rideBell', 'cowbell']);
const TOMS = new Set(['tomHigh', 'tomMid', 'tomLow', 'tomFloor']);
const SNARES = new Set(['snare', 'snareRim']);

const sounding = (b: ExpandedBeat) => !b.rest && (b.notes?.length ?? 0) + (b.drums?.length ?? 0) + (b.pitches?.length ?? 0) > 0;
const isOnset = (b: ExpandedBeat) => sounding(b) && !(b.notes?.length && b.notes.every((n) => n.tie));

/** Sounding MIDI pitches of a beat. Dead notes have no pitch. */
function pitches(track: Track, b: ExpandedBeat): number[] {
  if (track.kind === 'keys') return (b.pitches ?? []).map(parsePitch).filter((x): x is number => x !== null);
  const capo = track.capo ?? 0;
  const out: number[] = [];
  for (const n of b.notes ?? []) {
    if (typeof n.f !== 'number') continue;
    const open = parsePitch(track.tuning?.[n.s - 1] ?? '');
    if (open !== null) out.push(open + capo + n.f);
  }
  return out;
}

interface Onset {
  at: number;
  beat: ExpandedBeat;
}

function onsets(bar: ExpandedBar, trackId: string): Onset[] {
  const tb = bar.tracks[trackId];
  if (!tb) return [];
  const out: Onset[] = [];
  let at = 0;
  for (const b of tb.beats) {
    if (isOnset(b)) out.push({ at, beat: b });
    at += b.units;
  }
  return out;
}

/** Steps per quarter that put every onset of the bar on the grid: 16ths, 8th triplets, 16th triplets, 32nds. */
function stepsPerQuarter(bar: ExpandedBar): number {
  const ats: number[] = [];
  for (const tb of Object.values(bar.tracks)) {
    let at = 0;
    for (const b of tb.beats) {
      ats.push(at);
      at += b.units;
    }
  }
  for (const spq of [4, 3, 6, 8, 12]) if (ats.every((a) => (a * spq) % UNITS_PER_QUARTER === 0)) return spq;
  return 12;
}

/** One track as a step grid. `mark` picks the onset character, or null to leave the step silent. */
function grid(bar: ExpandedBar, trackId: string, spq: number, mark: (b: ExpandedBeat) => string | null): string {
  const step = UNITS_PER_QUARTER / spq;
  const n = Math.round(bar.units / step);
  const cells = Array<string>(n).fill('.');
  const tb = bar.tracks[trackId];
  if (tb) {
    let at = 0;
    for (const b of tb.beats) {
      const c = sounding(b) ? mark(b) : null;
      const i = Math.round(at / step);
      const len = Math.max(1, Math.round(b.units / step));
      if (c && i < n) {
        cells[i] = c;
        // Drums don't sustain; pitched notes do (a tie continues the previous note).
        if (!b.drums) for (let k = 1; k < len && i + k < n; k++) cells[i + k] = '-';
      }
      at += b.units;
    }
  }
  // A space every beat (every 8th-note group of 3 in compound meters) keeps the grid readable.
  const per = bar.timeSignature[1] === 8 && bar.timeSignature[0] % 3 === 0 ? (spq * 3) / 2 : spq;
  const groups: string[] = [];
  for (let i = 0; i < n; i += Math.max(1, Math.round(per))) groups.push(cells.slice(i, i + Math.round(per)).join(''));
  return `|${groups.join(' ')}|`;
}

const noteMark = (b: ExpandedBeat) => {
  if (b.notes?.every((n) => n.f === 'x')) return '/';
  if (b.notes?.every((n) => n.tie)) return '-';
  if (b.notes?.some((n) => n.tech?.includes('pm'))) return 'm';
  return 'x';
};

const drumMark = (set: Set<string>, ch: (p: string[]) => string) => (b: ExpandedBeat) => {
  const hit = (b.drums ?? []).filter((d) => set.has(d));
  return hit.length ? ch(hit) : null;
};

const names = (ps: number[]) => ps.map(pitchName).join(' ');

/** A content fingerprint of a played bar, all tracks. */
const barKey = (bar: ExpandedBar) =>
  JSON.stringify(
    Object.entries(bar.tracks)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, tb]) => [id, tb.beats.map((b) => [b.units, b.notes, b.drums, b.pitches, b.rest])]),
  );

const barLabel = (bar: ExpandedBar) => `${bar.sectionName} bar ${bar.sectionBar + 1}`;

export function reviewSong(song: Song): Review {
  const written = expand(song);
  const played = expand(song, { unrollRepeats: true });
  const tracks = song.tracks;
  const guitars = tracks.filter((t) => t.kind === 'guitar');
  const bass = tracks.find((t) => t.kind === 'bass');
  const drums = tracks.find((t) => t.kind === 'drums');
  const flags: ReviewFlag[] = [];
  // Exercises are loops by design: repetition and a static top line are the point there.
  const exercise = (song.meta.tags ?? []).includes('exercise');
  const flag = (kind: string, message: string) => {
    if (exercise && (kind === 'repetition' || kind === 'static-top' || kind === 'transitions')) return;
    flags.push({ kind, message });
  };
  const out: string[] = [];

  const secs = Math.round(played.totalSeconds);
  out.push(
    `# Review: "${song.meta.title}"`,
    `${played.bars.length} played bars, ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')} at ${song.tempo} BPM, key ${song.key ?? '(not set)'}. ` +
      `Arrangement: ${(song.arrangement ?? song.sections.map((s) => s.id)).join(' → ')}.`,
    'Grids: one character per step, a space between beats. x = note, m = palm-muted, / = dead-note strum, - = sustain, . = silence. ' +
      'Drums: K kick, S snare, H hats/ride (o = open hat), C crash, T toms. "top" is the guitar\'s highest note per onset, "bass" the bass notes.',
  );

  // ── Per written bar ──
  const seen = new Set<string>();
  for (const bar of written.bars) {
    const key = `${bar.sectionIndex}:${bar.sectionBar}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (bar.sectionBar === 0) {
      const sec = song.sections[bar.sectionIndex]!;
      out.push('', `## ${sec.name} (${sec.id})${sec.repeat ? ` ×${sec.repeat}` : ''}`);
    }
    const spq = stepsPerQuarter(bar);
    const chords = tracks.flatMap((t) => (bar.tracks[t.id]?.beats ?? []).filter((b) => b.chord && b.src.copy === 0).map((b) => b.chord!));
    const head = [
      `${bar.timeSignature.join('/')}`,
      bar.tempoChange && `${bar.tempoChange} BPM`,
      chords.length && `chords ${[...new Set(chords)].join(' ')}`,
    ]
      .filter(Boolean)
      .join(', ');
    out.push(`Bar ${bar.sectionBar + 1} (${head})${spq === 3 || spq === 6 ? ' [triplet grid]' : ''}`);
    const pad = (s: string) => s.padEnd(9);
    for (const t of tracks) {
      if (!bar.tracks[t.id]) continue;
      if (t.kind === 'drums') {
        const lines: [string, (b: ExpandedBeat) => string | null][] = [
          ['C', drumMark(CYMBALS, () => 'C')],
          ['H', drumMark(HATS, (h) => (h.includes('hhOpen') ? 'o' : 'x'))],
          ['T', drumMark(TOMS, () => 'x')],
          ['S', drumMark(SNARES, () => 'x')],
          ['K', drumMark(new Set(['kick']), () => 'x')],
        ];
        for (const [name, mark] of lines) {
          const g = grid(bar, t.id, spq, mark);
          if (/[^.| -]/.test(g)) out.push(`  ${pad(`${t.id}.${name}`)} ${g}`);
        }
        continue;
      }
      const g = grid(bar, t.id, spq, noteMark);
      const os = onsets(bar, t.id);
      let tail = '';
      if (t.kind === 'guitar' || t.kind === 'keys') {
        const tops = os
          .map((o) => pitches(t, o.beat))
          .filter((p) => p.length)
          .map((p) => Math.max(...p));
        if (tops.length) tail = `  top: ${names(tops)}`;
      } else if (t.kind === 'bass') {
        const lows = os
          .map((o) => pitches(t, o.beat))
          .filter((p) => p.length)
          .map((p) => Math.min(...p));
        if (lows.length) tail = `  bass: ${names(lows)}`;
      }
      out.push(`  ${pad(t.id)} ${g}${tail}`);
    }
  }

  // ── Facts per section (played order, first pass of each arrangement entry) ──
  out.push('', '## Facts per section');
  const bySection = new Map<string, ExpandedBar[]>();
  for (const bar of played.bars) {
    const k = bar.sectionId;
    if (!bySection.has(k)) bySection.set(k, []);
    bySection.get(k)!.push(bar);
  }
  const density = new Map<string, number>();
  for (const [id, bars] of bySection) {
    const sec = song.sections.find((s) => s.id === id)!;
    let notes = 0;
    let gOn = 0;
    let gOnKick = 0;
    const tops = new Set<number>();
    for (const bar of bars) {
      const kicks = new Set(
        drums
          ? onsets(bar, drums.id)
              .filter((o) => o.beat.drums?.includes('kick'))
              .map((o) => o.at)
          : [],
      );
      for (const t of tracks)
        for (const o of onsets(bar, t.id))
          notes += (o.beat.notes?.length ?? 0) + (o.beat.drums?.length ?? 0) + (o.beat.pitches?.length ?? 0);
      // Rhythm hits: chords, chugs and strums. Single-note lines are melody and needn't sit on the kick.
      for (const g of guitars)
        for (const o of onsets(bar, g.id)) {
          const n = o.beat.notes ?? [];
          if (n.length < 2 && !n.some((x) => x.tech?.includes('pm'))) continue;
          gOn++;
          if (kicks.has(o.at)) gOnKick++;
        }
      for (const g of guitars)
        for (const o of onsets(bar, g.id)) {
          const p = pitches(g, o.beat);
          if (p.length) tops.add(Math.max(...p));
        }
    }
    const perBar = notes / bars.length;
    density.set(id, perBar);
    const facts = [`${perBar.toFixed(1)} notes+hits per bar`];
    if (drums && gOn) facts.push(`${Math.round((100 * gOnKick) / gOn)} % of guitar chord/chug hits land on a kick`);
    if (guitars.length) facts.push(`guitar top line uses ${tops.size} pitch${tops.size === 1 ? '' : 'es'}`);
    out.push(`- ${sec.name}: ${facts.join('; ')}.`);

    if (drums && gOn >= 8 && gOnKick / gOn < 0.3)
      flag(
        'kick-lock',
        `${sec.name}: only ${Math.round((100 * gOnKick) / gOn)} % of the guitar's onsets have a kick under them. Unless the style wants it (reggae, jazz), put kicks on the riff's accents.`,
      );
    if (guitars.length && bars.length >= 4 && tops.size <= 2)
      flag(
        'static-top',
        `${sec.name}: the guitar's top note only uses ${names([...tops])} over ${bars.length} bars. Give the top line a melody that moves.`,
      );
  }

  // Chorus lift.
  const find = (re: RegExp) =>
    [...density.entries()].filter(([id]) => re.test(id) || re.test(song.sections.find((s) => s.id === id)!.name));
  const verses = find(/verse/i);
  const choruses = find(/chorus/i);
  if (verses.length && choruses.length) {
    const v = Math.max(...verses.map(([, d]) => d));
    for (const [id, d] of choruses)
      if (d < v)
        flag(
          'chorus-lift',
          `${song.sections.find((s) => s.id === id)!.name} has ${d.toFixed(1)} notes+hits per bar, less than the verse's ${v.toFixed(1)}. Make the chorus bigger (ride/crash, more kick, busier bass, higher voicing).`,
        );
  }

  // Verbatim repetition.
  const keys = played.bars.map(barKey);
  const distinct = new Set(keys).size;
  out.push(`- Distinct bars: ${distinct} of ${played.bars.length} played.`);
  if (played.bars.length >= 12 && distinct / played.bars.length < 0.35)
    flag(
      'repetition',
      `Only ${distinct} distinct bars in ${played.bars.length}. Vary repeats: a different last bar, a fill, an octave, a new bass line.`,
    );
  const occurrences = new Map<string, number>();
  const sectionKeys = new Map<string, string>();
  for (const [id, bars] of bySection) {
    const passes = new Map<number, string[]>();
    for (const bar of bars) {
      // Section `repeat` is a deliberate loop; only count arrangement occurrences (first pass of each).
      if (bar.pass > 0) continue;
      const p = bar.occurrence;
      if (!passes.has(p)) passes.set(p, []);
      passes.get(p)!.push(barKey(bar));
    }
    for (const ks of passes.values()) {
      const k = `${id}:${ks.join('|')}`;
      occurrences.set(k, (occurrences.get(k) ?? 0) + 1);
      sectionKeys.set(k, id);
    }
  }
  for (const [k, n] of occurrences)
    if (n > 2) {
      const sec = song.sections.find((s) => s.id === sectionKeys.get(k))!;
      flag(
        'repetition',
        `${sec.name} is played ${n} times note-for-note. Change something on the later passes (last bar, fill, groove, octave).`,
      );
    }

  // Section changes: a fill before, a cymbal on the downbeat.
  if (drums) {
    const missing: string[] = [];
    for (let i = 1; i < played.bars.length; i++) {
      const bar = played.bars[i]!;
      if (!bar.sectionStart || bar.sectionId === played.bars[i - 1]!.sectionId) continue;
      const first = onsets(bar, drums.id).find((o) => o.at === 0);
      if (!first?.beat.drums?.some((d) => CYMBALS.has(d))) missing.push(`${barLabel(bar)} (no crash on beat 1)`);
      const prev = played.bars[i - 1]!;
      const prevDrums = prev.tracks[drums.id];
      const groove = played.bars[i - 2]?.tracks[drums.id];
      const drumKey = (tb: typeof prevDrums) => JSON.stringify(tb?.beats.map((b) => [b.units, b.drums]));
      if (prevDrums && groove && drumKey(prevDrums) === drumKey(groove))
        missing.push(`${barLabel(prev)} (no fill into ${bar.sectionName})`);
    }
    if (missing.length)
      flag('transitions', `Section changes without a setup: ${missing.slice(0, 6).join('; ')}${missing.length > 6 ? '; …' : ''}.`);
  }

  // Drums on a straight grid under triplet guitar/bass, or the reverse.
  if (drums) {
    const clashes: string[] = [];
    for (const bar of written.bars) {
      const tripletOthers = tracks.some(
        (t) => t.kind !== 'drums' && bar.tracks[t.id]?.beats.some((b) => b.tuplet?.[0] === 3 && sounding(b)),
      );
      const dBeats = bar.tracks[drums.id]?.beats ?? [];
      const straightDrums = dBeats.some(
        (b) => !b.tuplet && sounding(b) && (UNITS_PER_QUARTER / b.units) % 2 === 0 && b.units < UNITS_PER_QUARTER,
      );
      const tripletDrums = dBeats.some((b) => b.tuplet?.[0] === 3);
      if (tripletOthers && straightDrums && !tripletDrums) clashes.push(barLabel(bar));
    }
    const uniq = [...new Set(clashes)];
    if (uniq.length)
      flag(
        'subdivision',
        `Triplets in the guitar or bass over straight 8ths/16ths in the drums: ${uniq.slice(0, 5).join(', ')}${uniq.length > 5 ? ', …' : ''}. Put the hats and kick on the triplet grid.`,
      );
  }

  // Bass against the chord symbols in force.
  if (bass) {
    const bad: string[] = [];
    for (const bar of played.bars) {
      const changes: { at: number; c: ReturnType<typeof parseChordSymbol> }[] = [];
      for (const t of tracks) {
        let at = 0;
        for (const b of bar.tracks[t.id]?.beats ?? []) {
          if (b.chord && b.src.copy === 0) changes.push({ at, c: parseChordSymbol(b.chord) });
          at += b.units;
        }
      }
      // Only where a chord symbol starts: that is where the bass must name the new chord.
      const bassAt = new Map(onsets(bar, bass.id).map((o) => [o.at, o.beat]));
      for (const ch of changes) {
        const b = bassAt.get(ch.at);
        const p = b && pitches(bass, b)[0];
        const c = ch.c;
        if (!c || p === undefined) continue;
        const tones = [c.root, c.bass, (c.root + 7) % 12, (c.root + (c.quality === 'minor' || c.quality === 'dim' ? 3 : 4)) % 12];
        if (c.extended) tones.push((c.root + 10) % 12, (c.root + 11) % 12, (c.root + 9) % 12);
        if (!tones.includes(p % 12) && !bad.includes(barLabel(bar))) bad.push(barLabel(bar));
      }
    }
    if (bad.length)
      flag(
        'bass-chords',
        `Bass plays a note outside the new chord where a chord symbol starts: ${bad.slice(0, 6).join(', ')}${bad.length > 6 ? ', …' : ''}. Play the chord's root (or a chord tone) when the chord changes.`,
      );
  }

  // Ending.
  const last = played.bars[played.bars.length - 1];
  if (last) {
    const ends = tracks
      .filter((t) => t.kind !== 'drums' && last.tracks[t.id])
      .map((t) => {
        const bs = last.tracks[t.id]!.beats;
        const lastSound = [...bs].reverse().find(sounding);
        return lastSound ? { t, b: lastSound } : null;
      })
      .filter((x): x is { t: Track; b: ExpandedBeat } => !!x);
    const held = ends.some(({ b }) => b.units >= UNITS_PER_QUARTER || b.notes?.some((n) => n.tech?.includes('lr')));
    const tonic = song.key ? parseChordSymbol(song.key)?.root : undefined;
    const lowest = ends.flatMap(({ t, b }) => pitches(t, b));
    const endsOnTonic = tonic === undefined || !lowest.length || Math.min(...lowest) % 12 === tonic;
    if (!held && !exercise) flag('ending', 'The song stops on a short note. End on a held chord (d:1 or d:2, lr) with kick + crash.');
    if (!endsOnTonic)
      flag(
        'ending',
        `The last bass/lowest note is ${pitchName(Math.min(...lowest)).replace(/-?\d$/, '')}, not the key's tonic. End (or loop) on the tonic.`,
      );
  }

  out.push('', flags.length ? `## Flags (${flags.length})` : '## Flags: none', ...flags.map((f) => `- [${f.kind}] ${f.message}`));
  out.push(
    '',
    'Now read the grids as a listener: does the kick land with the riff, does the bass follow the chords, does the top line make a melody, ' +
      'is each repeat changed, is the chorus bigger than the verse? Fix what fails (and any flag you agree with), then save.',
  );
  return { text: out.join('\n'), flags };
}
