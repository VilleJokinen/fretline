// Song validation (docs/04-validation.md). Stages 1–7; stage 8 (alphaTab round-trip) lives in
// roundtrip.ts so this module stays free of alphaTab.

import { chordMismatch, parseChordSymbol } from './chords.ts';
import { DRUM_PIECES, ID_PATTERNS, LEGATO_TECHNIQUES, LIMITS, TECHNIQUES } from './constants.ts';
import { DiagnosticBag, type Diagnostic, finalizeDiagnostics, ptr } from './diagnostics.ts';
import { expand, type Expanded, type ExpandedBar, type ExpandedBeat, playedBarCount } from './expand.ts';
import { type Beat, type Song, BarSchema, SongSchema, type Track } from './schema.ts';
import {
  barUnits,
  beatUnits,
  describeUnits,
  isValidDuration,
  isValidTuplet,
  TUPLET_RATIOS,
  unitsToQuarters,
  unitsToSeconds,
  UNITS_PER_TICK,
} from './timing.ts';
import { firstAscendingString, KEYS_RANGE, parsePitch, STRING_COUNTS } from './tuning.ts';
import { parseKey } from './harmony/key.ts';
import { PRODUCT_NAME } from './product.ts';

export interface ValidationResult {
  /** True when there are no errors. Warnings don't block. */
  ok: boolean;
  diagnostics: Diagnostic[];
  /** The parsed song, when it got past the schema. */
  song?: Song;
  /** Played timeline, when the song got past reference checks. */
  expanded?: Expanded;
}

const FORMAT = 'fretline.song';
const SUPPORTED_VERSION = 1;

/** Validate raw JSON text or an already-parsed value. */
/** Bars already found to fit the schema, by object: an edit shares every bar it didn't touch. */
const fitting = new WeakSet<object>();
/** Stands in for a bar that fits: every field of a bar is optional. */
const ANY_BAR = {};

/**
 * Whether `song` fits the schema, looking only into the bars not seen before (the schema is most of
 * the check of a very long song). False also means "look at it all": the full check names the fault.
 */
function fitsSchema(song: Record<string, unknown>): boolean {
  if (!Array.isArray(song.sections)) return false;
  const fresh: object[] = [];
  const stand = (bar: unknown) => {
    if (typeof bar !== 'object' || bar === null) return bar;
    if (fitting.has(bar)) return ANY_BAR;
    if (!BarSchema.safeParse(bar).success) return bar;
    fresh.push(bar);
    return ANY_BAR;
  };
  const sections = song.sections.map((s: unknown) => {
    const bars = (s as { bars?: unknown } | null)?.bars;
    return Array.isArray(bars) ? { ...(s as object), bars: bars.map(stand) } : s;
  });
  // A bar that doesn't fit stays in, so this fails on it.
  if (!SongSchema.safeParse({ ...song, sections }).success) return false;
  for (const bar of fresh) fitting.add(bar);
  return true;
}

/**
 * `validate` for a song that is never changed in place, as the editor's are: the same diagnostics,
 * without looking into bars it has seen. The result's `song` is `song` itself, not a copy.
 */
export function validateSnapshot(song: Song): ValidationResult {
  return validate(song, true);
}

export function validate(input: unknown, snapshot = false): ValidationResult {
  const bag = new DiagnosticBag();
  const done = (extra: Partial<ValidationResult> = {}): ValidationResult => ({
    ok: !bag.hasErrors,
    diagnostics: finalizeDiagnostics(bag.items, LIMITS.maxDiagnostics),
    ...extra,
  });

  // ── Stage 1: parse + schema ────────────────────────────────────────────────
  let raw = input;
  if (typeof input === 'string') {
    if (input.length > LIMITS.maxRawBytes) {
      bag.add('E003', '', `The song is ${(input.length / 1048576).toFixed(1)} MB; the limit is 2 MB.`, {
        hint: 'Use patterns, `times`, section `repeat` and `arrangement` to avoid writing bars out.',
      });
      return done();
    }
    try {
      raw = JSON.parse(input);
    } catch (e) {
      bag.add('E001', '', `Invalid JSON: ${(e as Error).message}`);
      return done();
    }
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    bag.add('E001', '', 'The song must be a JSON object.');
    return done();
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== FORMAT) {
    bag.add('E002', '/format', `"format" must be "${FORMAT}".`, { expected: FORMAT, actual: String(obj.format) });
  }
  if (obj.version !== SUPPORTED_VERSION) {
    const v = obj.version;
    const newer = typeof v === 'number' && v > SUPPORTED_VERSION;
    bag.add(
      'E002',
      '/version',
      newer ? `Format version ${v} is newer than this ${PRODUCT_NAME} supports.` : `"version" must be ${SUPPORTED_VERSION}.`,
      {
        expected: SUPPORTED_VERSION,
        actual: String(v),
        hint: newer ? `Update ${PRODUCT_NAME}.` : undefined,
      },
    );
  }
  if (bag.hasErrors) return done();

  const parsed = snapshot && fitsSchema(obj) ? { success: true as const, data: obj as unknown as Song } : SongSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = ptr(...(issue.path as (string | number)[]));
      const { message, hint } = schemaIssue(issue);
      bag.add('E001', path, message, { hint });
    }
    return done();
  }
  const song = parsed.data;

  // ── Stage 2: ids, limits, references ───────────────────────────────────────
  checkStructure(song, bag);
  if (bag.hasErrors) return done({ song });

  // ── Stage 3: expand ────────────────────────────────────────────────────────
  const played = playedBarCount(song);
  if (played > LIMITS.maxExpandedBars) {
    bag.add('E003', '/arrangement', `The song expands to ${played} bars; the limit is ${LIMITS.maxExpandedBars}.`, {
      expected: LIMITS.maxExpandedBars,
      actual: played,
      hint: 'Shorten the arrangement or reduce section repeats.',
    });
    return done({ song });
  }

  // Durations must be valid before any tick math, so check them first.
  checkDurationValues(song, bag);
  if (bag.hasErrors) return done({ song });

  const expanded = expand(song, { unrollRepeats: true });

  // ── Stages 4–6: rhythm, instrument, techniques ─────────────────────────────
  const tracks = new Map(song.tracks.map((t) => [t.id, t]));
  checkBars(song, expanded, tracks, bag);
  checkTimeline(song, expanded, tracks, bag);

  // ── Stage 7: playability + style (warnings) ────────────────────────────────
  checkWarnings(song, expanded, bag);

  const mins = Math.floor(expanded.totalSeconds / 60);
  const secs = Math.round(expanded.totalSeconds % 60);
  const n = expanded.bars.length;
  bag.add('I001', '', `Expands to ${n} bar${n === 1 ? '' : 's'}, ${mins}:${String(secs).padStart(2, '0')} at the written tempo.`, {
    actual: expanded.bars.length,
  });

  return done({ song, expanded });
}

/** Field names LLMs tend to guess, mapped to the real ones. */
const FIELD_ALIASES: Record<string, string> = {
  duration: 'd',
  dur: 'd',
  length: 'd',
  string: 's',
  fret: 'f',
  technique: 'tech',
  techniques: 'tech',
  effects: 'tech',
  repeats: 'repeat',
  bpm: 'tempo',
  time: 'timeSignature',
  timeSig: 'timeSignature',
  dotted: 'dots',
  triplet: 'tuplet',
  type: 'kind',
};

function schemaIssue(issue: { code: string; message: string; path: PropertyKey[]; keys?: string[] }): { message: string; hint?: string } {
  const where = issue.path.length ? ` at ${ptr(...(issue.path as (string | number)[]))}` : '';
  if (issue.code === 'unrecognized_keys' && issue.keys) {
    const fixes = issue.keys.filter((k) => Object.hasOwn(FIELD_ALIASES, k)).map((k) => `"${k}" → "${FIELD_ALIASES[k]}"`);
    return {
      message: `Unknown field${issue.keys.length > 1 ? 's' : ''} ${issue.keys.map((k) => `"${k}"`).join(', ')}${where}.`,
      hint: fixes.length ? `Rename ${fixes.join(', ')}.` : 'Remove the field; see the format spec for allowed fields.',
    };
  }
  const field = issue.path.length ? `"${String(issue.path[issue.path.length - 1])}"` : 'The song';
  if (issue.message.endsWith('received undefined')) return { message: `${field}${where} is missing.` };
  return { message: `${field}${where}: ${issue.message}.`.replace(/\.\.$/, '.') };
}

// ── Stage 2 ──────────────────────────────────────────────────────────────────

function checkStructure(song: Song, bag: DiagnosticBag) {
  if (song.tracks.length > LIMITS.maxTracks) {
    bag.add('E003', '/tracks', `The song has ${song.tracks.length} tracks; the limit is ${LIMITS.maxTracks}.`, {
      expected: LIMITS.maxTracks,
      actual: song.tracks.length,
    });
  }
  if (song.sections.length > LIMITS.maxSections) {
    bag.add('E003', '/sections', `The song has ${song.sections.length} sections; the limit is ${LIMITS.maxSections}.`, {
      expected: LIMITS.maxSections,
      actual: song.sections.length,
    });
  }
  if (song.meta.author === 'claude' && song.meta.license !== 'original') {
    bag.add('E006', '/meta/license', 'Songs written by Claude must set meta.license to "original".', {
      expected: 'original',
      actual: String(song.meta.license),
      hint: 'Add "license": "original" to meta, and only write original music.',
    });
  }

  const checkIds = (kind: keyof typeof ID_PATTERNS, ids: [string, string][]) => {
    const seen = new Map<string, string>();
    for (const [id, path] of ids) {
      if (!ID_PATTERNS[kind].test(id)) {
        const max = kind === 'track' ? 24 : 32;
        const what =
          kind === 'bar'
            ? `letters, digits, "_" and "-", at most ${max} characters`
            : `lowercase letters, digits and dashes, starting with a letter, at most ${max} characters`;
        bag.add('E005', path, `Invalid ${kind} id "${id}".`, {
          hint:
            kind === 'bar' ? `Use ${what}, or leave bar ids out (the app adds them).` : `Use ${what} (e.g. "${suggestId(id) || kind}").`,
          actual: id,
        });
      }
      const first = seen.get(id);
      if (first) bag.add('E004', path, `Duplicate ${kind} id "${id}" (first used at ${first}).`, { actual: id });
      else seen.set(id, path);
    }
  };
  checkIds(
    'track',
    song.tracks.map((t, i) => [t.id, ptr('tracks', i, 'id')]),
  );
  checkIds(
    'section',
    song.sections.map((s, i) => [s.id, ptr('sections', i, 'id')]),
  );
  checkIds(
    'bar',
    song.sections.flatMap((s, i) =>
      s.bars.flatMap((b, j): [string, string][] => (b.id === undefined ? [] : [[b.id, ptr('sections', i, 'bars', j, 'id')]])),
    ),
  );
  checkIds(
    'pattern',
    Object.keys(song.patterns ?? {}).map((id) => [id, ptr('patterns', id)]),
  );

  // Tunings: required on fretted tracks, valid pitches, sensible string counts.
  song.tracks.forEach((t, i) => {
    if (t.kind !== 'guitar' && t.kind !== 'bass') return;
    if (!t.tuning) {
      bag.add('E001', ptr('tracks', i), `Track "${t.id}" is a ${t.kind} track and needs a "tuning".`, {
        hint: t.kind === 'guitar' ? 'Standard: ["E4","B3","G3","D3","A2","E2"]' : 'Standard: ["G2","D2","A1","E1"]',
      });
      return;
    }
    const range = STRING_COUNTS[t.kind];
    if (t.tuning.length < range.min || t.tuning.length > range.max) {
      bag.add('E001', ptr('tracks', i, 'tuning'), `A ${t.kind} tuning needs ${range.min}–${range.max} strings, not ${t.tuning.length}.`);
    }
    t.tuning.forEach((p, k) => {
      // Below C0 (MIDI 12) the score has no way to write the note, and the song would not open.
      if ((parsePitch(p) ?? 0) < 12) {
        bag.add('E033', ptr('tracks', i, 'tuning', k), `Invalid pitch "${p}" in the tuning.`, {
          hint: 'Use scientific pitch: letter, optional # or b, octave, e.g. "C#2".',
          actual: p,
        });
      }
    });
  });
  if (bag.hasErrors) return;

  const trackKinds = new Map(song.tracks.map((t) => [t.id, t.kind]));
  const sectionIds = new Set(song.sections.map((s) => s.id));
  (song.arrangement ?? []).forEach((id, i) => {
    if (!sectionIds.has(id)) {
      bag.add('E021', ptr('arrangement', i), `The arrangement refers to unknown section "${id}".`, {
        hint: `Known sections: ${[...sectionIds].map((s) => `"${s}"`).join(', ')}.`,
        actual: id,
      });
    }
  });

  song.sections.forEach((s, si) => {
    s.bars.forEach((bar, bi) => {
      for (const [tid, entry] of Object.entries(bar.tracks ?? {})) {
        const p = ptr('sections', si, 'bars', bi, 'tracks', tid);
        const loc = { section: s.id, bar: bi + 1, track: tid };
        const kind = trackKinds.get(tid);
        if (!kind) {
          bag.add('E020', p, `Bar ${bi + 1} of section "${s.id}" uses unknown track "${tid}".`, {
            location: loc,
            hint: `Known tracks: ${[...trackKinds.keys()].map((t) => `"${t}"`).join(', ')}.`,
            actual: tid,
          });
          continue;
        }
        const hasBeats = entry.beats !== undefined;
        const hasPattern = entry.pattern !== undefined;
        if (hasBeats === hasPattern) {
          bag.add('E024', p, `Track "${tid}" in bar ${bi + 1} of "${s.id}" needs exactly one of "beats" or "pattern".`, {
            location: loc,
            hint: 'To leave the track silent for the bar, remove the entry entirely.',
          });
          continue;
        }
        if (hasPattern) {
          // Own names only: a file can ask for a pattern or a technique called "toString".
          const pat = Object.hasOwn(song.patterns ?? {}, entry.pattern!) ? song.patterns![entry.pattern!] : undefined;
          if (!pat) {
            bag.add('E022', `${p}/pattern`, `Unknown pattern "${entry.pattern}".`, {
              location: loc,
              hint: `Known patterns: ${
                Object.keys(song.patterns ?? {})
                  .map((x) => `"${x}"`)
                  .join(', ') || 'none'
              }.`,
              actual: entry.pattern,
            });
          } else if (pat.kind !== kind) {
            bag.add('E023', `${p}/pattern`, `Pattern "${entry.pattern}" is for ${pat.kind} but track "${tid}" is ${kind}.`, {
              location: loc,
              expected: kind,
              actual: pat.kind,
            });
          }
        }
      }
    });
  });
}

const suggestId = (id: string): string =>
  id
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .replace(/-+/g, '-')
    .replace(/-$/, '')
    .slice(0, 24);

// ── Durations (E012) — checked before any tick math ──────────────────────────

function forEachAuthoredBeatList(
  song: Song,
  fn: (beats: Beat[], path: string, loc: { section?: string; bar?: number; track?: string }) => void,
) {
  song.sections.forEach((s, si) =>
    s.bars.forEach((bar, bi) => {
      for (const [tid, entry] of Object.entries(bar.tracks ?? {})) {
        if (entry.beats)
          fn(entry.beats, ptr('sections', si, 'bars', bi, 'tracks', tid, 'beats'), { section: s.id, bar: bi + 1, track: tid });
      }
    }),
  );
  for (const [id, pat] of Object.entries(song.patterns ?? {})) fn(pat.beats, ptr('patterns', id, 'beats'), {});
}

function checkDurationValues(song: Song, bag: DiagnosticBag) {
  forEachAuthoredBeatList(song, (beats, path, loc) => {
    beats.forEach((b, k) => {
      if (isValidDuration(b.d) && (!b.tuplet || isValidTuplet(b.tuplet))) return;
      const p = `${path}/${k}`;
      const location = { ...loc, beat: k + 1 };
      if (!isValidDuration(b.d)) {
        bag.add('E012', `${p}/d`, `Unsupported duration d:${b.d}.`, {
          location,
          hint: 'Use 1, 2, 4, 8, 16, 32 or 64 (whole … 64th). Dots and tuplets change the length.',
          actual: b.d,
        });
      }
      if (b.tuplet && !isValidTuplet(b.tuplet)) {
        bag.add('E012', `${p}/tuplet`, `Unsupported tuplet [${b.tuplet.join(', ')}].`, {
          location,
          hint: `Supported ratios: ${TUPLET_RATIOS.map((r) => `[${r.join(',')}]`).join(' ')}.`,
          actual: `[${b.tuplet.join(', ')}]`,
        });
      }
    });
  });
}

// ── Stages 4–6, per authored bar ─────────────────────────────────────────────

function checkBars(song: Song, expanded: Expanded, tracks: Map<string, Track>, bag: DiagnosticBag) {
  const checkedEntries = new Set<string>();
  const checkedPatterns = new Set<string>();
  for (const bar of expanded.bars) {
    const sec = song.sections[bar.sectionIndex]!;
    const want = barUnits(bar.timeSignature);
    for (const [tid, tb] of Object.entries(bar.tracks)) {
      const track = tracks.get(tid)!;
      const loc = { section: sec.id, bar: bar.sectionBar + 1, track: tid };
      const tsKey = bar.timeSignature.join('/');

      // Beat-level checks: once per authored beat list.
      const listKey = tb.patternId ? `pattern:${tb.patternId}` : tb.entryPath;
      const seenList = tb.patternId ? checkedPatterns : checkedEntries;
      if (!seenList.has(listKey)) {
        seenList.add(listKey);
        checkBeatList(tb.beats, track, tb.patternId ? { track: tid } : loc, bag);
      }

      // Bar length: once per authored entry and time signature.
      const lenKey = `${listKey}@${tsKey}`;
      if (checkedEntries.has(lenKey)) continue;
      checkedEntries.add(lenKey);
      if (tb.units !== want) {
        const ts = `${bar.timeSignature[0]}/${bar.timeSignature[1]}`;
        const diff = tb.units - want;
        const what = `Bar ${bar.sectionBar + 1} of section '${sec.id}', track '${tid}'`;
        if (tb.patternId) {
          bag.add(
            'E013',
            `${tb.entryPath}/pattern`,
            `${what} uses pattern '${tb.patternId}', which lasts ${unitsToQuarters(tb.units)} quarter notes, but ${ts} needs exactly ${unitsToQuarters(want)}.`,
            {
              location: loc,
              hint: `Write this bar's beats out, or make a separate pattern for ${ts}.`,
              expected: want / UNITS_PER_TICK,
              actual: tb.units / UNITS_PER_TICK,
            },
          );
        } else {
          bag.add(
            'E010',
            tb.beatsPath,
            `${what}, lasts ${unitsToQuarters(tb.units)} quarter notes but ${ts} needs exactly ${unitsToQuarters(want)}.`,
            {
              location: loc,
              hint: lengthHint(diff, tb.beats),
              expected: want / UNITS_PER_TICK,
              actual: tb.units / UNITS_PER_TICK,
            },
          );
        }
      }
    }
  }
}

function lengthHint(diff: number, beats: ExpandedBeat[]): string {
  const amount = describeUnits(Math.abs(diff));
  if (diff > 0) {
    const last = beats[beats.length - 1];
    const lastFix =
      last && last.units > diff && beatUnits({ d: last.d * 2 }) === last.units - diff
        ? ` or change the last beat from d:${last.d} to d:${last.d * 2}`
        : '';
    return `The bar is ${amount} too long. Remove ${amount}${lastFix}.`;
  }
  return `The bar is ${amount} too short. Add ${amount}, or a rest of that length.`;
}

function checkBeatList(beats: ExpandedBeat[], track: Track, loc: { section?: string; bar?: number; track?: string }, bag: DiagnosticBag) {
  const kind = track.kind;
  const tuning = (track.tuning ?? []).map((p) => parsePitch(p) ?? 0);
  const maxFret = track.frets ?? 24;

  // E011: tuplet groups must be complete, i.e. sum to a whole number of the group's nominal span.
  let groupStart = -1;
  let groupUnits = 0;
  let groupSmallest = 0;
  let groupRatio: readonly number[] | undefined;
  const closeGroup = () => {
    if (groupStart < 0 || !groupRatio) return;
    // One full group of the smallest value: num of them fill den plain beats of that value.
    const span = beatUnits({ d: groupSmallest }) * groupRatio[1]!;
    if (groupUnits % span !== 0) {
      const b = beats[groupStart]!;
      bag.add('E011', b.src.path, `Incomplete ${groupRatio[0]}:${groupRatio[1]} tuplet group starting at beat ${b.src.beatIndex + 1}.`, {
        location: { ...loc, beat: b.src.beatIndex + 1 },
        hint: `Tuplet beats come in complete groups: ${groupRatio[0]} beats with "tuplet": [${groupRatio.join(',')}] (or "times": ${groupRatio[0]}).`,
      });
    }
    groupStart = -1;
    groupUnits = 0;
    groupSmallest = 0;
    groupRatio = undefined;
  };

  beats.forEach((b, i) => {
    const p = b.src.path;
    const L = () => ({ ...loc, beat: b.src.beatIndex + 1 });
    const once = b.src.copy === 0;

    if (b.tuplet) {
      if (groupRatio && (groupRatio[0] !== b.tuplet[0] || groupRatio[1] !== b.tuplet[1])) closeGroup();
      if (groupStart < 0) {
        groupStart = i;
        groupRatio = b.tuplet;
      }
      groupUnits += b.units;
      groupSmallest = Math.max(groupSmallest, b.d);
    } else closeGroup();

    if (!once) return;

    const notes = b.notes ?? [];
    const count = notes.length + (b.drums?.length ?? 0) + (b.pitches?.length ?? 0);
    if (b.rest && count > 0) {
      bag.add('E036', p, "A rest can't also have notes, drums or pitches.", {
        location: L(),
        hint: 'Remove "rest": true, or remove the notes.',
      });
    }
    if (!b.rest && count === 0) {
      bag.add('E037', p, 'Empty beat: no notes and not a rest.', { location: L(), hint: 'Add notes, or set "rest": true.' });
    }

    const wrongKind = (field: string, ok: string) =>
      bag.add('E034', `${p}/${field}`, `"${field}" can't be used on a ${kind} track.`, {
        location: L(),
        hint: `Use "${ok}" on ${kind} tracks.`,
      });
    const noteField = kind === 'drums' ? 'drums' : kind === 'keys' ? 'pitches' : 'notes';
    if (b.notes && kind !== 'guitar' && kind !== 'bass') wrongKind('notes', noteField);
    if (b.drums && kind !== 'drums') wrongKind('drums', noteField);
    if (b.pitches && kind !== 'keys') wrongKind('pitches', noteField);

    // E041: beat-level techniques that don't fit the track kind.
    const fretted = kind === 'guitar' || kind === 'bass';
    for (const f of ['whammy', 'tremolo', 'pick'] as const) {
      if (b[f] !== undefined && !fretted) bag.add('E041', `${p}/${f}`, `"${f}" only applies to guitar and bass tracks.`, { location: L() });
    }
    for (const f of ['flam', 'accent'] as const) {
      if (b[f] !== undefined && kind !== 'drums') {
        bag.add('E041', `${p}/${f}`, `"${f}" only applies to drum tracks.`, {
          location: L(),
          hint: f === 'accent' && fretted ? 'Use the note technique "ac" instead.' : undefined,
        });
      }
    }

    if (b.whammy) {
      const values = b.whammy.type === 'custom' ? b.whammy.points.map((pt) => pt[1]) : [b.whammy.amount];
      const offsets = b.whammy.type === 'custom' ? b.whammy.points.map((pt) => pt[0]) : [];
      if (values.some((v) => v < LIMITS.whammyMin || v > LIMITS.whammyMax) || !offsetsOk(offsets)) {
        bag.add(
          'E043',
          `${p}/whammy`,
          `Whammy values must be between ${LIMITS.whammyMin} and +${LIMITS.whammyMax} quarter-tones, with point offsets rising from 0 to 60.`,
          { location: L() },
        );
      }
    }

    if (fretted) {
      const strings = new Set<number>();
      notes.forEach((n, k) => {
        const np = () => `${p}/notes/${k}`;
        if (n.s < 1 || n.s > tuning.length) {
          bag.add('E030', `${np()}/s`, `String ${n.s} doesn't exist on a ${tuning.length}-string ${kind}.`, {
            location: L(),
            hint: `Strings are numbered 1 (highest) to ${tuning.length} (lowest).`,
            expected: `1–${tuning.length}`,
            actual: n.s,
          });
        }
        if (n.f !== 'x' && (n.f < 0 || n.f > maxFret)) {
          bag.add('E031', `${np()}/f`, `Fret ${n.f} is out of range (0–${maxFret}).`, {
            location: L(),
            expected: `0–${maxFret}`,
            actual: n.f,
          });
        }
        if (strings.has(n.s)) {
          bag.add('E032', `${np()}/s`, `Two notes on string ${n.s} in one beat.`, {
            location: L(),
            hint: 'A string can only sound one note at a time. Move one note to another string.',
          });
        }
        strings.add(n.s);
        for (const [ti, t] of (n.tech ?? []).entries()) {
          if (!Object.hasOwn(TECHNIQUES, t)) {
            bag.add('E040', `${np()}/tech/${ti}`, `Unknown technique "${t}".`, {
              location: L(),
              hint: `Known techniques: ${Object.keys(TECHNIQUES).join(', ')}.`,
              actual: t,
            });
          }
        }
        if (n.bend) {
          const bd = n.bend;
          if (bd.type === 'custom') {
            const values = bd.points.map((pt) => pt[1]);
            if (values.some((v) => v < 0 || v > LIMITS.bendMaxQuarterTones) || !offsetsOk(bd.points.map((pt) => pt[0]))) {
              bag.add(
                'E043',
                `${np()}/bend`,
                `Bend points need offsets rising from 0 to 60 and values from 0 to ${LIMITS.bendMaxQuarterTones} quarter-tones (4 = whole step).`,
                { location: L() },
              );
            }
          }
          if (n.f === 'x') bag.add('E043', `${np()}/bend`, "A dead note can't be bent.", { location: L() });
        }
      });
    } else if (kind === 'drums') {
      (b.drums ?? []).forEach((d, k) => {
        if (!Object.hasOwn(DRUM_PIECES, d)) {
          bag.add('E035', `${p}/drums/${k}`, `Unknown drum piece "${d}".`, {
            location: L(),
            hint: `Known pieces: ${Object.keys(DRUM_PIECES).join(', ')}.`,
            actual: d,
          });
        }
      });
    } else if (kind === 'keys') {
      (b.pitches ?? []).forEach((x, k) => {
        const m = parsePitch(x);
        if (m === null || m < KEYS_RANGE.min || m > KEYS_RANGE.max) {
          bag.add('E033', `${p}/pitches/${k}`, m === null ? `Invalid pitch "${x}".` : `Pitch "${x}" is outside the keyboard range A0–C8.`, {
            location: L(),
            hint: 'Use scientific pitch: letter, optional # or b, octave, e.g. "C#4". Middle C is C4.',
            actual: x,
          });
        }
      });
    }
  });
  closeGroup();
}

const offsetsOk = (offsets: number[]): boolean =>
  offsets.every((o, i) => o >= 0 && o <= LIMITS.pointOffsetMax && (i === 0 || o >= offsets[i - 1]!));

// ── Stage 6, across the played timeline: ties and legato targets ────────────

interface TrackStep {
  bar: ExpandedBar;
  beat: ExpandedBeat | null; // null = rest bar for an omitted track
}

function locOf(song: Song, bar: ExpandedBar, trackId: string, beat: ExpandedBeat) {
  // Pattern beats have no single musical location; point at the pattern only.
  if (beat.src.path.startsWith('/patterns/')) return { track: trackId, beat: beat.src.beatIndex + 1 };
  return { section: song.sections[bar.sectionIndex]!.id, bar: bar.sectionBar + 1, track: trackId, beat: beat.src.beatIndex + 1 };
}

function checkTimeline(song: Song, expanded: Expanded, tracks: Map<string, Track>, bag: DiagnosticBag) {
  for (const track of tracks.values()) {
    if (track.kind !== 'guitar' && track.kind !== 'bass') continue;

    // Checks one pair of consecutive beats on the track.
    const pair = (prev: TrackStep | null, step: TrackStep) => {
      const b = step.beat;
      if (b?.notes) {
        b.notes.forEach((n, k) => {
          if (!n.tie) return;
          const src = prev?.beat?.notes?.find((x) => x.s === n.s);
          const ok = src && !prev!.beat!.rest && src.f === n.f && src.f !== 'x';
          if (!ok) {
            bag.add(
              'E042',
              `${b.src.path}/notes/${k}`,
              `Tied note on string ${n.s} has no matching note on that string in the previous beat.`,
              {
                location: locOf(song, step.bar, track.id, b),
                hint: 'A tie continues the same string and fret from the beat before. Remove "tie", or add the note to the previous beat.',
              },
            );
          }
        });
      }
      // W103 / W104: legato techniques need a destination in the next beat on the same string.
      const pb = prev?.beat;
      if (!pb?.notes) return;
      pb.notes.forEach((n, k) => {
        for (const t of n.tech ?? []) {
          if (!LEGATO_TECHNIQUES.has(t)) continue;
          const dest = b?.notes?.find((x) => x.s === n.s);
          const path = `${pb.src.path}/notes/${k}`;
          if (!dest || b?.rest) {
            bag.add('W103', path, `"${t}" on string ${n.s} has no destination note on that string in the next beat.`, {
              location: locOf(song, prev!.bar, track.id, pb),
              hint: '"h", "sl" and "ss" go on the first note; the next note on the same string is the target.',
            });
          } else if (t === 'h' && typeof n.f === 'number' && dest.f === n.f) {
            // A downward "h" is a pull-off, which the token covers; only a same-fret target is wrong.
            bag.add('W104', path, `Hammer-on from fret ${n.f} to the same fret on string ${n.s}.`, {
              location: locOf(song, prev!.bar, track.id, pb),
              hint: 'Change the destination fret or remove "h".',
            });
          }
        }
      });
    };

    let prev: TrackStep | null = null;
    // Track bars are shared between repeats of an authored bar: after the first visit only the
    // pair across the bar line can give a new result.
    const seen = new Set<object>();
    for (const bar of expanded.bars) {
      const tb = bar.tracks[track.id];
      if (!tb) {
        const step = { bar, beat: null };
        pair(prev, step);
        prev = step;
        continue;
      }
      if (seen.has(tb)) {
        pair(prev, { bar, beat: tb.beats[0]! });
        prev = { bar, beat: tb.beats[tb.beats.length - 1]! };
        continue;
      }
      seen.add(tb);
      for (const beat of tb.beats) {
        const step = { bar, beat };
        pair(prev, step);
        prev = step;
      }
    }
    // Legato on the very last beat of the song.
    const last = prev?.beat;
    last?.notes?.forEach((n, k) => {
      if ((n.tech ?? []).some((t) => LEGATO_TECHNIQUES.has(t))) {
        bag.add(
          'W103',
          `${last.src.path}/notes/${k}`,
          `Legato technique on string ${n.s} in the last beat of the song has no destination.`,
          {
            location: locOf(song, prev!.bar, track.id, last),
          },
        );
      }
    });
  }
}

// ── Stage 7: warnings ────────────────────────────────────────────────────────

function checkWarnings(song: Song, expanded: Expanded, bag: DiagnosticBag) {
  // W100: tuning order.
  song.tracks.forEach((t, i) => {
    if (!t.tuning) return;
    const s = firstAscendingString(t.tuning.map((p) => parsePitch(p) ?? 0));
    if (s) {
      bag.add(
        'W100',
        ptr('tracks', i, 'tuning'),
        `Track "${t.id}": string ${s} is higher than string ${s - 1}. Tunings go from string 1 (highest) to the lowest string.`,
        {
          hint: 'The array is probably reversed.',
        },
      );
    }
  });

  // W105: tempo range.
  const tempoWarn = (bpm: number, path: string) => {
    if (bpm < 40 || bpm > 300) bag.add('W105', path, `Tempo ${bpm} BPM is outside the usual 40–300 range.`, { actual: bpm });
  };
  tempoWarn(song.tempo, '/tempo');
  song.sections.forEach((s, si) =>
    s.bars.forEach((b, bi) => b.tempo !== undefined && tempoWarn(b.tempo, ptr('sections', si, 'bars', bi, 'tempo'))),
  );

  // W109: practice tempos.
  const pr = song.meta.practice;
  if (pr?.startTempo !== undefined && pr.targetTempo !== undefined && pr.startTempo > pr.targetTempo) {
    bag.add('W109', '/meta/practice/startTempo', `Practice startTempo (${pr.startTempo}) is higher than targetTempo (${pr.targetTempo}).`, {
      hint: 'The speed trainer ramps up from startTempo to targetTempo.',
    });
  }

  // W113: a key the harmony analysis can't read.
  const checkKey = (key: string | undefined, path: string) => {
    if (key !== undefined && !parseKey(key))
      bag.add(
        'W113',
        path,
        `Key "${key}" isn't a key ${PRODUCT_NAME} can read, so harmony tools will infer the key from the notes instead.`,
        {
          hint: 'Write a tonic and a mode: "Am", "F#", "Bb major", "C# minor", "E dorian", "A harmonic minor".',
        },
      );
  };
  checkKey(song.key, '/key');
  song.sections.forEach((s, i) => checkKey(s.key, ptr('sections', i, 'key')));

  const fastUnits = beatUnits({ d: 16 });
  song.tracks.forEach((track, ti) => {
    const isFretted = track.kind === 'guitar' || track.kind === 'bass';
    let plays = false;
    let prevBeat: ExpandedBeat | null = null;
    const densityChecked = new Set<string>();
    const reported = new Set<string>();
    // Expanded track bars are shared between repeats of the same authored bar, so beat-local
    // results are computed once per authored bar and reused.
    const onsetsOf = new Map<object, number>();

    // W102: position jump into a fast note, compared with the previous beat on the track.
    const checkJump = (bar: ExpandedBar, b: ExpandedBeat, prev: ExpandedBeat | null) => {
      // An empty list of beats (refused for its length) has no first beat.
      if (!b || !prev || b.units > fastUnits) return;
      const a = fretted(prev);
      const f = fretted(b);
      if (!a.length || !f.length) return;
      const jump = Math.abs(avg(f) - avg(a));
      if (jump > 7) {
        bag.add('W102', b.src.path, `Position jump of ${Math.round(jump)} frets into a fast note (${describeUnits(b.units)}).`, {
          location: locOf(song, bar, track.id, b),
          hint: 'At fast note values, stay within about 5 frets, and move position at phrase boundaries.',
        });
      }
    };

    for (const bar of expanded.bars) {
      const tb = bar.tracks[track.id];
      if (!tb) {
        prevBeat = null;
        continue;
      }
      let onsets = onsetsOf.get(tb);
      if (onsets !== undefined) {
        // Seen before: only the jump across the bar line can differ.
        if (isFretted) checkJump(bar, tb.beats[0]!, prevBeat);
        prevBeat = tb.beats[tb.beats.length - 1] ?? null;
      } else {
        onsets = 0;
        for (const b of tb.beats) {
          const sounding = !b.rest && (b.notes?.length ?? 0) + (b.drums?.length ?? 0) + (b.pitches?.length ?? 0) > 0;
          if (sounding) plays = true;
          if (sounding && !(b.notes ?? []).every((n) => n.tie)) onsets++;
          if (isFretted) {
            checkJump(bar, b, prevBeat);
            if (b.src.copy === 0 && !reported.has(`${b.src.path}#open`)) {
              reported.add(`${b.src.path}#open`);
              (b.notes ?? []).forEach((n, k) => {
                const bad = n.f === 0 && !n.tie && (n.bend || n.tech?.some((t) => t === 'v' || t === 'vw'));
                if (bad) {
                  bag.add(
                    'W112',
                    `${b.src.path}/notes/${k}`,
                    `${n.bend ? 'Bend' : 'Vibrato'} on open string ${n.s}: an open string can't be bent or shaken.`,
                    {
                      location: locOf(song, bar, track.id, b),
                      hint: 'Play the note fretted on a lower string (e.g. 5th fret of the next string down), or drop the technique.',
                    },
                  );
                }
              });
            }
            if (b.src.copy === 0) {
              const frets = fretted(b);
              if (frets.length > 1) {
                const lo = Math.min(...frets);
                const hi = Math.max(...frets);
                if (hi - lo > 5) {
                  bag.add('W101', b.src.path, `Stretch of ${hi - lo} frets in one beat (frets ${lo}–${hi}).`, {
                    location: locOf(song, bar, track.id, b),
                    hint: 'Keep chord shapes within 4–5 frets, or re-voice the chord in another position.',
                  });
                }
              }
            }
          }
          if (track.kind === 'drums' && b.src.copy === 0 && !reported.has(b.src.path)) {
            const pieces = b.drums ?? [];
            const hands = pieces.filter((p) => !FEET.has(p));
            if (pieces.length > 4 || hands.length > 2) {
              reported.add(b.src.path);
              bag.add(
                'W108',
                `${b.src.path}/drums`,
                hands.length > 2
                  ? `${hands.length} hand-played pieces at once (${hands.join(', ')}); a drummer has two hands.`
                  : `${pieces.length} drum pieces hit at once; a drummer has two hands and two feet.`,
                {
                  location: locOf(song, bar, track.id, b),
                  hint: 'At most two of snare, toms and cymbals per beat, plus kick and hi-hat pedal. On a crash, drop the hi-hat.',
                },
              );
            }
          }
          // W110: chord symbol vs the notes under it.
          if (b.chord && b.src.copy === 0 && track.kind !== 'drums' && !reported.has(b.src.path)) {
            const sym = parseChordSymbol(b.chord);
            const pitches = beatPitches(track, b);
            // With a capo, guitarists label either the sounding chord or the shape; accept both.
            const shape = track.capo ? pitches.map((x) => x - track.capo!) : pitches;
            const why = sym && chordMismatch(sym, pitches) && chordMismatch(sym, shape);
            if (why) {
              reported.add(b.src.path);
              bag.add('W110', `${b.src.path}/chord`, `Chord symbol "${b.chord}" doesn't match the notes: ${why}.`, {
                location: locOf(song, bar, track.id, b),
                hint: 'Name the chord from the sounding notes (string tuning + fret), or fix the frets. The guitarist reads this label.',
              });
            }
          }
          prevBeat = b;
        }
        onsetsOf.set(tb, onsets);
      }
      // W111: density on parts the user plays.
      if (track.role === 'lead' || track.role === 'rhythm') {
        const seconds = unitsToSeconds(bar.units, bar.tempo);
        const perSecond = onsets / seconds;
        const key = `${tb.entryPath}@${bar.tempo}`;
        if (perSecond > 16 && !densityChecked.has(key)) {
          densityChecked.add(key);
          bag.add('W111', tb.beatsPath, `Very dense part: ${perSecond.toFixed(1)} notes per second at ${bar.tempo} BPM.`, {
            location: { section: bar.sectionId, bar: bar.sectionBar + 1, track: track.id },
            hint: 'Check that this is playable, or lower the tempo or use longer note values.',
            actual: Math.round(perSecond * 10) / 10,
          });
        }
      }
    }
    if (!plays) {
      bag.add('W106', ptr('tracks', ti), `Track "${track.id}" never plays a note.`, { hint: 'Remove the track, or give it some notes.' });
    }
  });
}

const FEET = new Set(['kick', 'hhPedal']);

/** Sounding MIDI pitches of a beat (guitar/bass from tuning, capo and fret; keys as written). */
function beatPitches(track: Track, b: ExpandedBeat): number[] {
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

const fretted = (b: ExpandedBeat): number[] =>
  (b.notes ?? []).filter((n) => !n.tie && typeof n.f === 'number' && n.f > 0).map((n) => n.f as number);

const avg = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
