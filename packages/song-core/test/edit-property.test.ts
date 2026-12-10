// Edit ops never break a valid song (docs: tab editor plan, E1). Random op sequences run on
// every valid fixture; after each op the song must still validate with no errors, and note
// ops must leave every track's rhythm exactly as it was.

import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import { DRUM_LANES, TECHNIQUES } from '../src/constants.ts';
import { KEYS_RANGE } from '../src/tuning.ts';
import {
  beatsAt,
  cycleBend,
  deleteBeat,
  insertRest,
  setDuration,
  setTuplet,
  deleteNote,
  EditError,
  makeRest,
  setBeatProps,
  setFret,
  toggleTechnique,
  toggleTie,
  writtenBars,
  insertBar,
  duplicateBar,
  deleteBar,
  setBarTempo,
  setBarMarker,
  setTimeSignature,
  addSection,
  renameSection,
  setSectionRepeat,
  duplicateSection,
  playSectionAgain,
  moveSection,
  removeSection,
  rangeOf,
  transpose,
  moveToString,
  clearRange,
  duplicateRange,
  pasteClip,
  copyRange,
  toggleDrum,
  removeDrum,
  toggleDrumFlag,
  togglePitch,
  removePitch,
  type Caret,
  type EditOptions,
  type EditResult,
} from '../src/edit/index.ts';
import type { Song } from '../src/schema.ts';
import { validate } from '../src/validate.ts';
import { loadFixtures } from './helpers.ts';

const TOKENS = Object.keys(TECHNIQUES);
type Op = (s: Song, c: Caret, o: EditOptions) => EditResult;
const OPS: { name: string; arb: fc.Arbitrary<Op> }[] = [
  { name: 'fret', arb: fc.oneof(fc.integer({ min: 0, max: 26 }), fc.constant('x' as const)).map((f) => (s, c, o) => setFret(s, c, f, o)) },
  { name: 'delete', arb: fc.constant((s, c, o) => deleteNote(s, c, o)) },
  { name: 'rest', arb: fc.constant((s, c, o) => makeRest(s, c, o)) },
  { name: 'tech', arb: fc.constantFrom(...TOKENS).map((t) => (s, c, o) => toggleTechnique(s, c, t, o)) },
  { name: 'bend', arb: fc.constant((s, c, o) => cycleBend(s, c, o)) },
  { name: 'tie', arb: fc.constant((s, c, o) => toggleTie(s, c, o)) },
  {
    name: 'beat',
    arb: fc
      .constantFrom<Parameters<typeof setBeatProps>[2]>(
        { chord: 'A5' },
        { chord: undefined },
        { pick: 'up' },
        { text: 'x' },
        { tremolo: 16 },
      )
      .map((p) => (s, c, o) => setBeatProps(s, c, p, o)),
  },
];

const DUR = fc.constantFrom(1, 2, 4, 8, 16, 32);
const RHYTHM_OPS: { name: string; arb: fc.Arbitrary<Op> }[] = [
  {
    name: 'duration',
    arb: fc.tuple(DUR, fc.nat(2)).map(
      ([d, dots]) =>
        (s, c, o) =>
          setDuration(s, c, d, dots, o),
    ),
  },
  {
    name: 'insert',
    arb: fc.tuple(DUR, fc.nat(1)).map(
      ([d, dots]) =>
        (s, c, o) =>
          insertRest(s, c, d, dots, o),
    ),
  },
  { name: 'deleteBeat', arb: fc.constant((s, c, o) => deleteBeat(s, c, o)) },
  {
    name: 'tuplet',
    arb: fc
      .constantFrom<[number, number] | null>([3, 2], [5, 4], [6, 4], [7, 4], [9, 8], null)
      .map((r) => (s, c, o) => setTuplet(s, c, r, o)),
  },
];

/** Every track's rhythm per written bar: what note ops must never change. */
const rhythm = (s: Song) =>
  JSON.stringify(
    writtenBars(s).map((b) => s.tracks.map((t) => beatsAt(s, [b], t.id, 0).beats.map((x) => [x.d, x.dots ?? 0, x.tuplet ?? null]))),
  );

const errors = (s: Song) => validate(s).diagnostics.filter((d) => d.severity === 'error');

const fixtures = loadFixtures('valid').filter((f) => (f.json as Song).tracks.some((t) => t.kind === 'guitar' || t.kind === 'bass'));

describe('edit ops keep songs valid', () => {
  for (const fx of fixtures) {
    test(fx.name, () => {
      const start = validate(fx.json).song!;
      const editable = start.tracks.filter((t) => t.kind === 'guitar' || t.kind === 'bass');
      const nBars = writtenBars(start).length;
      const step = fc.record({
        op: fc.oneof(...OPS.map((o) => o.arb)),
        track: fc.nat(editable.length - 1),
        bar: fc.nat(nBars - 1),
        beat: fc.nat(40),
        string: fc.integer({ min: 1, max: 8 }),
        scope: fc.constantFrom<'bar' | 'pattern'>('bar', 'pattern'),
      });
      fc.assert(
        fc.property(fc.array(step, { minLength: 1, maxLength: 25 }), (steps) => {
          let s = start;
          const r0 = rhythm(s);
          for (const st of steps) {
            const t = editable[st.track]!;
            const beats = beatsAt(s, writtenBars(s), t.id, st.bar).beats.length;
            const caret: Caret = {
              trackId: t.id,
              bar: st.bar,
              beat: st.beat % beats,
              string: 1 + ((st.string - 1) % (t.tuning?.length ?? 1)),
            };
            try {
              s = st.op(s, caret, { scope: st.scope }).song;
            } catch (e) {
              if (!(e instanceof EditError)) throw e;
              continue;
            }
            const errs = errors(s);
            if (errs.length) throw new Error(`${JSON.stringify(caret)} → ${errs.map((d) => `${d.code} ${d.message}`).join('; ')}`);
          }
          expect(rhythm(s)).toBe(r0);
        }),
        { numRuns: 100, seed: 4242 },
      );
    });
  }
});

describe('note and rhythm ops together keep songs valid', () => {
  for (const fx of fixtures) {
    test(fx.name, () => {
      const start = validate(fx.json).song!;
      const editable = start.tracks.filter((t) => t.kind === 'guitar' || t.kind === 'bass');
      const nBars = writtenBars(start).length;
      const step = fc.record({
        op: fc.oneof(...OPS.map((o) => o.arb), ...RHYTHM_OPS.map((o) => o.arb)),
        track: fc.nat(editable.length - 1),
        bar: fc.nat(nBars - 1),
        beat: fc.nat(40),
        string: fc.integer({ min: 1, max: 8 }),
        scope: fc.constantFrom<'bar' | 'pattern'>('bar', 'pattern'),
      });
      fc.assert(
        fc.property(fc.array(step, { minLength: 1, maxLength: 25 }), (steps) => {
          let s = start;
          for (const st of steps) {
            const t = editable[st.track]!;
            const beats = beatsAt(s, writtenBars(s), t.id, st.bar).beats.length;
            const caret: Caret = {
              trackId: t.id,
              bar: st.bar,
              beat: st.beat % beats,
              string: 1 + ((st.string - 1) % (t.tuning?.length ?? 1)),
            };
            try {
              s = st.op(s, caret, { scope: st.scope }).song;
            } catch (e) {
              if (!(e instanceof EditError)) throw e;
              continue;
            }
            const errs = errors(s);
            if (errs.length) throw new Error(`${JSON.stringify(caret)} → ${errs.map((d) => `${d.code} ${d.message}`).join('; ')}`);
          }
          expect(writtenBars(s)).toHaveLength(nBars);
        }),
        { numRuns: 100, seed: 4242 },
      );
    });
  }
});

const STRUCTURE_OPS: fc.Arbitrary<Op>[] = [
  fc.constantFrom<'before' | 'after'>('before', 'after').map((w) => (s, c) => insertBar(s, c, w)),
  fc.constant((s, c) => duplicateBar(s, c)),
  fc.constant((s, c) => deleteBar(s, c)),
  fc.option(fc.integer({ min: 20, max: 400 })).map((t) => (s, c) => setBarTempo(s, c, t)),
  fc.option(fc.constantFrom('Solo', 'x')).map((m) => (s, c) => setBarMarker(s, c, m)),
  fc
    .option(fc.tuple(fc.integer({ min: 1, max: 13 }), fc.constantFrom(2, 4, 8, 16)))
    .map((ts) => (s, c) => setTimeSignature(s, c, ts as [number, 2 | 4 | 8 | 16] | null)),
  fc.integer({ min: 1, max: 4 }).map((n) => (s, c) => addSection(s, c, 'New', n)),
  fc.constant((s, c) => renameSection(s, c, 'Renamed')),
  fc.option(fc.integer({ min: 1, max: 4 })).map((n) => (s, c) => setSectionRepeat(s, c, n)),
  fc.constantFrom<'after' | 'unique'>('after', 'unique').map((m) => (s, c) => duplicateSection(s, c, m)),
  fc.constant((s, c) => playSectionAgain(s, c)),
  fc.constantFrom<-1 | 1>(-1, 1).map((d) => (s, c) => moveSection(s, c, d)),
  fc.constant((s, c) => removeSection(s, c)),
];

describe('structure ops with note and rhythm ops keep songs valid', () => {
  for (const fx of fixtures) {
    test(fx.name, () => {
      const start = validate(fx.json).song!;
      const editable = start.tracks.filter((t) => t.kind === 'guitar' || t.kind === 'bass');
      const step = fc.record({
        op: fc.oneof(...STRUCTURE_OPS, ...STRUCTURE_OPS, ...OPS.map((o) => o.arb), ...RHYTHM_OPS.map((o) => o.arb)),
        track: fc.nat(editable.length - 1),
        bar: fc.nat(200),
        beat: fc.nat(40),
        string: fc.integer({ min: 1, max: 8 }),
      });
      fc.assert(
        fc.property(fc.array(step, { minLength: 1, maxLength: 20 }), (steps) => {
          let s = start;
          for (const st of steps) {
            const t = editable[st.track]!;
            const bars = writtenBars(s);
            const bar = st.bar % bars.length;
            const caret: Caret = {
              trackId: t.id,
              bar,
              beat: st.beat % beatsAt(s, bars, t.id, bar).beats.length,
              string: 1 + ((st.string - 1) % (t.tuning?.length ?? 1)),
            };
            const before = JSON.stringify(s);
            try {
              const next = st.op(s, caret, {}).song;
              if (JSON.stringify(s) !== before) throw new Error('an edit op changed its input song');
              s = next;
            } catch (e) {
              if (!(e instanceof EditError)) throw e;
              continue;
            }
            const errs = errors(s);
            if (errs.length) throw new Error(`${JSON.stringify(caret)} → ${errs.map((d) => `${d.code} ${d.message}`).join('; ')}`);
          }
        }),
        { numRuns: 60, seed: 4242 },
      );
    });
  }
});

describe('range ops keep songs valid', () => {
  for (const fx of fixtures) {
    test(fx.name, () => {
      const start = validate(fx.json).song!;
      const editable = start.tracks.filter((t) => t.kind === 'guitar' || t.kind === 'bass');
      const pos = fc.record({ bar: fc.nat(200), beat: fc.nat(40) });
      const step = fc.record({ op: fc.nat(4), track: fc.nat(editable.length - 1), a: pos, b: pos, c: pos });
      fc.assert(
        fc.property(fc.array(step, { minLength: 1, maxLength: 12 }), (steps) => {
          let s = start;
          for (const st of steps) {
            const t = editable[st.track]!;
            const bars = writtenBars(s);
            const caret = (p: { bar: number; beat: number }): Caret => {
              const bar = p.bar % bars.length;
              return { trackId: t.id, bar, beat: p.beat % beatsAt(s, bars, t.id, bar).beats.length, string: 1 };
            };
            const range = rangeOf(caret(st.a), caret(st.b));
            const before = JSON.stringify(s);
            try {
              const next =
                st.op === 0
                  ? clearRange(s, range).song
                  : st.op === 1
                    ? duplicateRange(s, range).song
                    : st.op === 2
                      ? pasteClip(s, caret(st.c), copyRange(s, range)).song
                      : st.op === 3
                        ? transpose(s, caret(st.a), range, st.c.beat % 2 ? 1 : -2).song
                        : moveToString(s, caret(st.a), range, st.c.beat % 2 ? 1 : -1).song;
              if (JSON.stringify(s) !== before) throw new Error('a range op changed its input song');
              s = next;
            } catch (e) {
              if (!(e instanceof EditError)) throw e;
              continue;
            }
            const errs = errors(s);
            if (errs.length) throw new Error(`${JSON.stringify(range)} → ${errs.map((d) => `${d.code} ${d.message}`).join('; ')}`);
          }
          expect(writtenBars(s)).toHaveLength(writtenBars(start).length);
        }),
        { numRuns: 60, seed: 99 },
      );
    });
  }
});

const DRUM_OPS: fc.Arbitrary<Op>[] = [
  fc.constant((s, c, o) => toggleDrum(s, c, o)),
  fc.constant((s, c, o) => removeDrum(s, c, o)),
  fc.constantFrom<'accent' | 'flam'>('accent', 'flam').map((f) => (s, c, o) => toggleDrumFlag(s, c, f, o)),
  fc.constant((s, c, o) => makeRest(s, c, o)),
  fc
    .constantFrom<Parameters<typeof setBeatProps>[2]>({ text: 'fill' }, { dynamic: 'ff' }, { pick: 'up' })
    .map((p) => (s, c, o) => setBeatProps(s, c, p, o)),
  ...RHYTHM_OPS.map((o) => o.arb),
];

describe('drum ops keep songs valid', () => {
  for (const fx of loadFixtures('valid').filter((f) => (f.json as Song).tracks.some((t) => t.kind === 'drums'))) {
    test(fx.name, () => {
      const start = validate(fx.json).song!;
      const drums = start.tracks.filter((t) => t.kind === 'drums');
      const nBars = writtenBars(start).length;
      const step = fc.record({
        op: fc.oneof(...DRUM_OPS),
        track: fc.nat(drums.length - 1),
        bar: fc.nat(nBars - 1),
        beat: fc.nat(40),
        lane: fc.integer({ min: 1, max: DRUM_LANES.length }),
        scope: fc.constantFrom<'bar' | 'pattern'>('bar', 'pattern'),
      });
      fc.assert(
        fc.property(fc.array(step, { minLength: 1, maxLength: 25 }), (steps) => {
          let s = start;
          for (const st of steps) {
            const t = drums[st.track]!;
            const beats = beatsAt(s, writtenBars(s), t.id, st.bar).beats.length;
            const caret: Caret = { trackId: t.id, bar: st.bar, beat: st.beat % beats, string: st.lane };
            const before = JSON.stringify(s);
            let next: Song;
            try {
              next = st.op(s, caret, { scope: st.scope }).song;
            } catch (e) {
              if (!(e instanceof EditError)) throw e;
              continue;
            }
            if (JSON.stringify(s) !== before) throw new Error('a drum op changed its input song');
            s = next;
            const errs = errors(s);
            if (errs.length) throw new Error(`${JSON.stringify(caret)} → ${errs.map((d) => `${d.code} ${d.message}`).join('; ')}`);
          }
          expect(writtenBars(s)).toHaveLength(nBars);
        }),
        { numRuns: 100, seed: 4242 },
      );
    });
  }
});

const KEYS_OPS: fc.Arbitrary<Op>[] = [
  fc.constant((s, c, o) => togglePitch(s, c, o)),
  fc.constant((s, c, o) => removePitch(s, c, o)),
  fc.constant((s, c, o) => makeRest(s, c, o)),
  fc.constantFrom(1, -1, 12, -12).map((n) => (s, c) => transpose(s, c, null, n)),
  fc
    .constantFrom<Parameters<typeof setBeatProps>[2]>({ chord: 'C' }, { dynamic: 'p' }, { tremolo: 16 })
    .map((p) => (s, c, o) => setBeatProps(s, c, p, o)),
  ...RHYTHM_OPS.map((o) => o.arb),
];

describe('keys ops keep songs valid', () => {
  for (const fx of loadFixtures('valid').filter((f) => (f.json as Song).tracks.some((t) => t.kind === 'keys'))) {
    test(fx.name, () => {
      const start = validate(fx.json).song!;
      const keys = start.tracks.filter((t) => t.kind === 'keys');
      const nBars = writtenBars(start).length;
      const step = fc.record({
        op: fc.oneof(...KEYS_OPS),
        track: fc.nat(keys.length - 1),
        bar: fc.nat(nBars - 1),
        beat: fc.nat(40),
        // Mostly the middle of the keyboard, where songs have notes, plus both ends.
        row: fc.oneof(fc.integer({ min: 30, max: 70 }), fc.constantFrom(1, KEYS_RANGE.max - KEYS_RANGE.min + 1)),
        scope: fc.constantFrom<'bar' | 'pattern'>('bar', 'pattern'),
      });
      fc.assert(
        fc.property(fc.array(step, { minLength: 1, maxLength: 25 }), (steps) => {
          let s = start;
          for (const st of steps) {
            const t = keys[st.track]!;
            const beats = beatsAt(s, writtenBars(s), t.id, st.bar).beats.length;
            const caret: Caret = { trackId: t.id, bar: st.bar, beat: st.beat % beats, string: st.row };
            try {
              s = st.op(s, caret, { scope: st.scope }).song;
            } catch (e) {
              if (!(e instanceof EditError)) throw e;
              continue;
            }
            const errs = errors(s);
            if (errs.length) throw new Error(`${JSON.stringify(caret)} → ${errs.map((d) => `${d.code} ${d.message}`).join('; ')}`);
          }
          expect(writtenBars(s)).toHaveLength(nBars);
        }),
        { numRuns: 100, seed: 4242 },
      );
    });
  }
});
