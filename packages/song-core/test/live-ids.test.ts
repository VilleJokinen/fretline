// Stable bar ids (docs/22, ADR 0011): every edit op keeps them, copies never share them, and
// they change nothing about how a song sounds or renders.

import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import {
  addSection,
  beatsAt,
  clearRange,
  deleteBar,
  deleteBeat,
  deleteNote,
  duplicateBar,
  duplicateRange,
  duplicateSection,
  EditError,
  insertBar,
  insertRest,
  makeRest,
  moveSection,
  playSectionAgain,
  rangeOf,
  removeSection,
  removeTrack,
  setBarMarker,
  setBarTempo,
  setDuration,
  setFret,
  setSectionRepeat,
  setTimeSignature,
  toggleTechnique,
  transpose,
  writtenBars,
  compact,
  type Caret,
  type EditOptions,
} from '../src/edit/index.ts';
import { assignBarIds, newBarId, stripBarIds } from '../src/live/index.ts';
import type { Song } from '../src/schema.ts';
import { toAlphaTex } from '../src/to-alphatex.ts';
import { validate } from '../src/validate.ts';
import { baseSong, loadFixtures } from './helpers.ts';

const ids = (s: Song) => s.sections.flatMap((x) => x.bars.map((b) => b.id));
const fixtures = loadFixtures('valid').map((f) => ({ name: f.name, song: validate(f.json).song! }));

describe('assignBarIds', () => {
  test('gives every bar a unique id and keeps existing ones', () => {
    const s = baseSong() as Song;
    s.sections[0]!.bars[0]!.id = 'keep';
    const out = assignBarIds(s);
    const all = ids(out);
    expect(all[0]).toBe('keep');
    expect(all.every((x) => typeof x === 'string' && /^[a-z0-9]{10}$|^keep$/.test(x))).toBe(true);
    expect(new Set(all).size).toBe(all.length);
    expect(assignBarIds(out)).toBe(out);
  });

  test('re-ids a repeated id on its later bars only', () => {
    let n = 0;
    const s = assignBarIds(baseSong() as Song, () => `b${n++}`);
    const dup = { ...s, sections: [{ ...s.sections[0]!, bars: [...s.sections[0]!.bars, { ...s.sections[0]!.bars[0]! }] }] } as Song;
    const out = assignBarIds(dup, () => `n${n++}`);
    expect(ids(out)[0]).toBe('b0');
    expect(ids(out).at(-1)).toMatch(/^n/);
  });

  test('new ids are url-safe and differ', () => {
    const many = new Set(Array.from({ length: 2000 }, newBarId));
    expect(many.size).toBe(2000);
  });

  for (const fx of fixtures) {
    test(`${fx.name}: ids change nothing that renders`, () => {
      const withIds = assignBarIds(fx.song);
      expect(validate(withIds).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(toAlphaTex(withIds).tex).toBe(toAlphaTex(fx.song).tex);
      expect(stripBarIds(withIds)).toEqual(fx.song);
      expect(compact(withIds).sections.flatMap((x) => x.bars.map((b) => b.id))).toEqual(ids(withIds));
    });
  }
});

describe('validation of bar ids', () => {
  test('a repeated bar id is an error', () => {
    const s = baseSong();
    s.sections[0].bars.push(structuredClone(s.sections[0].bars[0]));
    s.sections[0].bars[0].id = 'x1';
    s.sections[0].bars[1].id = 'x1';
    expect(validate(s).diagnostics.map((d) => d.code)).toContain('E004');
  });
  test('a malformed bar id is an error', () => {
    const s = baseSong();
    s.sections[0].bars[0].id = 'has space';
    expect(validate(s).diagnostics.map((d) => d.code)).toContain('E005');
  });
});

type Op = (s: Song, c: Caret, o: EditOptions) => Song;
const OPS: fc.Arbitrary<Op>[] = [
  fc.integer({ min: 0, max: 12 }).map((f) => (s, c, o) => setFret(s, c, f, o).song),
  fc.constant((s, c, o) => deleteNote(s, c, o).song),
  fc.constant((s, c, o) => makeRest(s, c, o).song),
  fc.constant((s, c, o) => toggleTechnique(s, c, 'pm', o).song),
  fc.constantFrom(4, 8, 16).map((d) => (s, c, o) => setDuration(s, c, d, 0, o).song),
  fc.constant((s, c, o) => insertRest(s, c, 8, 0, o).song),
  fc.constant((s, c, o) => deleteBeat(s, c, o).song),
  fc.constantFrom<'before' | 'after'>('before', 'after').map((w) => (s, c) => insertBar(s, c, w).song),
  fc.constant((s, c) => duplicateBar(s, c).song),
  fc.constant((s, c) => deleteBar(s, c).song),
  fc.constant((s, c) => setBarTempo(s, c, 100).song),
  fc.constant((s, c) => setBarMarker(s, c, 'm').song),
  fc.constantFrom<[number, number] | null>([3, 4], [7, 8], null).map((ts) => (s, c) => setTimeSignature(s, c, ts as never).song),
  fc.constant((s, c) => addSection(s, c, 'New', 2).song),
  fc.constantFrom<'after' | 'unique'>('after', 'unique').map((m) => (s, c) => duplicateSection(s, c, m).song),
  fc.constant((s, c) => playSectionAgain(s, c).song),
  fc.constantFrom<-1 | 1>(-1, 1).map((d) => (s, c) => moveSection(s, c, d).song),
  fc.constant((s, c) => removeSection(s, c).song),
  fc.constant((s, c) => setSectionRepeat(s, c, 2).song),
  fc.constant((s, c) => clearRange(s, rangeOf(c, { ...c, bar: c.bar + 1 })).song),
  fc.constant((s, c) => duplicateRange(s, rangeOf(c, { ...c, beat: c.beat + 2 })).song),
  fc.constant((s, c) => transpose(s, c, rangeOf(c, { ...c, bar: c.bar + 1 }), 1).song),
];

describe('edit ops keep bar ids', () => {
  const guitarFixtures = fixtures.filter((f) => f.song.tracks.some((t) => t.kind === 'guitar' || t.kind === 'bass'));
  for (const fx of guitarFixtures) {
    test(fx.name, () => {
      const start = assignBarIds(fx.song);
      const editable = start.tracks.filter((t) => t.kind === 'guitar' || t.kind === 'bass');
      const step = fc.record({
        op: fc.oneof(...OPS),
        track: fc.nat(editable.length - 1),
        bar: fc.nat(400),
        beat: fc.nat(40),
        string: fc.nat(7),
      });
      fc.assert(
        fc.property(fc.array(step, { minLength: 1, maxLength: 20 }), (steps) => {
          let s = start;
          for (const st of steps) {
            const t = editable[st.track]!;
            const wb = writtenBars(s);
            const bar = st.bar % wb.length;
            const n = beatsAt(s, wb, t.id, bar).beats.length;
            const caret: Caret = { trackId: t.id, bar, beat: st.beat % Math.max(1, n), string: 1 + (st.string % (t.tuning?.length ?? 1)) };
            const before = new Set(ids(s));
            let next: Song;
            try {
              next = st.op(s, caret, { scope: 'bar' });
            } catch (e) {
              if (!(e instanceof EditError)) throw e;
              continue;
            }
            const after = ids(next).filter((x) => x !== undefined);
            // No op invents, changes or copies an id; new bars come without one.
            expect(new Set(after).size).toBe(after.length);
            for (const id of after) expect(before.has(id)).toBe(true);
            // ...and no op drops one: the only bars without an id are the ones it added.
            const missing = ids(next).length - after.length;
            expect(missing).toBe(Math.max(0, ids(next).length - before.size));
            s = assignBarIds(next);
          }
        }),
        { numRuns: 60, seed: 2212 },
      );
    });
  }

  test('removing a track keeps ids', () => {
    let s = assignBarIds(fixtures.find((f) => f.song.tracks.length > 1)!.song);
    const before = ids(s);
    s = removeTrack(s, s.tracks[0]!.id).song;
    expect(ids(s)).toEqual(before);
  });
});
