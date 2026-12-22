// The L1 gate (docs/22): random editor ops by three simulated users, delivered in random
// interleavings, converge to byte-identical Song JSON that validates.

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
  setBarMarker,
  setBarTempo,
  setDuration,
  setFret,
  setSectionRepeat,
  setTimeSignature,
  setTuplet,
  toggleTechnique,
  toggleTie,
  transpose,
  writtenBars,
  type Caret,
} from '../src/edit/index.ts';
import { applyOps, flatten, LiveDoc, shareKeys, type Batch, type Sequenced, type UndoStep } from '../src/live/index.ts';
import type { Song } from '../src/schema.ts';
import { validate } from '../src/validate.ts';
import { loadFixtures } from './helpers.ts';

type Op = (s: Song, c: Caret) => Song;
const NOTE_OPS: fc.Arbitrary<Op>[] = [
  fc.integer({ min: 0, max: 12 }).map((f) => (s, c) => setFret(s, c, f).song),
  fc.integer({ min: 0, max: 12 }).map((f) => (s, c) => setFret(s, c, f).song),
  fc.constant((s, c) => deleteNote(s, c).song),
  fc.constant((s, c) => makeRest(s, c).song),
  fc.constantFrom('pm', 'h', 'v', 'sl').map((t) => (s, c) => toggleTechnique(s, c, t).song),
  fc.constant((s, c) => toggleTie(s, c).song),
];
const RHYTHM_OPS: fc.Arbitrary<Op>[] = [
  fc.constantFrom(4, 8, 16).map((d) => (s, c) => setDuration(s, c, d, 0).song),
  fc.constant((s, c) => setDuration(s, c, 8, 1).song),
  fc.constant((s, c) => insertRest(s, c, 16, 0).song),
  fc.constant((s, c) => deleteBeat(s, c).song),
  fc.constantFrom<[number, number] | null>([3, 2], null).map((r) => (s, c) => setTuplet(s, c, r).song),
];
const STRUCTURE_OPS: fc.Arbitrary<Op>[] = [
  fc.constantFrom<'before' | 'after'>('before', 'after').map((w) => (s, c) => insertBar(s, c, w).song),
  fc.constant((s, c) => duplicateBar(s, c).song),
  fc.constant((s, c) => deleteBar(s, c).song),
  fc.constant((s, c) => setBarTempo(s, c, 90).song),
  fc.constant((s, c) => setBarMarker(s, c, 'x').song),
  fc.constantFrom<[number, number] | null>([3, 4], [7, 8], null).map((ts) => (s, c) => setTimeSignature(s, c, ts as never).song),
  fc.constant((s, c) => addSection(s, c, 'New', 1).song),
  fc.constantFrom<'after' | 'unique'>('after', 'unique').map((m) => (s, c) => duplicateSection(s, c, m).song),
  fc.constant((s, c) => playSectionAgain(s, c).song),
  fc.constantFrom<-1 | 1>(-1, 1).map((d) => (s, c) => moveSection(s, c, d).song),
  fc.constant((s, c) => removeSection(s, c).song),
  fc.constant((s, c) => setSectionRepeat(s, c, 2).song),
  fc.constant((s, c) => clearRange(s, rangeOf(c, { ...c, beat: c.beat + 3 })).song),
  fc.constant((s, c) => duplicateRange(s, rangeOf(c, { ...c, beat: c.beat + 1 })).song),
  fc.constant((s, c) => transpose(s, c, rangeOf(c, { ...c, bar: c.bar + 1 }), 1).song),
];

const fixtures = loadFixtures('valid')
  .map((f) => ({ name: f.name, song: validate(f.json).song! }))
  .filter((f) => f.song.tracks.some((t) => t.kind === 'guitar' || t.kind === 'bass'));

type Action =
  | { t: 'edit'; who: number; op: Op; track: number; bar: number; beat: number; string: number }
  | { t: 'undo'; who: number }
  | { t: 'send'; who: number }
  | { t: 'recv'; who: number };

const action = (ops: fc.Arbitrary<Op>[]): fc.Arbitrary<Action> =>
  fc.oneof(
    {
      weight: 4,
      arbitrary: fc.record({
        t: fc.constant('edit' as const),
        who: fc.nat(2),
        op: fc.oneof(...ops),
        track: fc.nat(3),
        bar: fc.nat(500),
        beat: fc.nat(40),
        string: fc.nat(7),
      }),
    },
    { weight: 1, arbitrary: fc.record({ t: fc.constant('undo' as const), who: fc.nat(2) }) },
    { weight: 3, arbitrary: fc.record({ t: fc.constant('send' as const), who: fc.nat(2) }) },
    { weight: 3, arbitrary: fc.record({ t: fc.constant('recv' as const), who: fc.nat(2) }) },
  );

/** Run a scenario; returns the clients' final songs and the server's. */
function run(start: Song, actions: Action[]) {
  const keys = shareKeys(start);
  const docs = [0, 1, 2].map((i) => new LiveDoc(keys, 0, { user: `u${i}` }, `c${i}`));
  const outbox: Batch[][] = [[], [], []];
  const undo: UndoStep[][] = [[], [], []];
  const log: Sequenced[] = [];
  const server = new Map(keys);
  const send = (who: number) => {
    const b = outbox[who]!.shift();
    if (!b) return;
    applyOps(server, b.ops);
    log.push({ ...b, seq: log.length + 1, at: 0 });
  };
  const recv = (who: number) => {
    const d = docs[who]!;
    const next = log[d.seq];
    if (next) expect(d.receive(next)).toBe(true);
  };
  for (const a of actions) {
    const d = docs[a.who]!;
    if (a.t === 'send') send(a.who);
    else if (a.t === 'recv') recv(a.who);
    else if (a.t === 'undo') {
      const step = undo[a.who]!.pop();
      if (!step) continue;
      const r = d.local(d.undoOps(step));
      if (r) outbox[a.who]!.push(r.batch);
    } else {
      const s = d.song;
      const editable = s.tracks.filter((t) => t.kind === 'guitar' || t.kind === 'bass');
      if (!editable.length) continue;
      const t = editable[a.track % editable.length]!;
      const wb = writtenBars(s);
      const bar = a.bar % wb.length;
      const n = beatsAt(s, wb, t.id, bar).beats.length;
      const caret: Caret = { trackId: t.id, bar, beat: a.beat % Math.max(1, n), string: 1 + (a.string % (t.tuning?.length ?? 1)) };
      let after: Song;
      try {
        after = a.op(s, caret);
      } catch (e) {
        if (!(e instanceof EditError)) throw e;
        continue;
      }
      const r = d.edit(after);
      if (r) {
        outbox[a.who]!.push(r.batch);
        undo[a.who]!.push(r.undo);
      }
    }
  }
  // Everyone reconnects: all outboxes reach the server, every client catches up.
  for (let who = 0; who < 3; who++) while (outbox[who]!.length) send(who);
  for (const d of docs) while (d.seq < log.length) expect(d.receive(log[d.seq]!)).toBe(true);
  return { songs: docs.map((d) => d.song), server: flatten(server), pending: docs.map((d) => d.pending.length) };
}

function check(start: Song, actions: Action[]) {
  const r = run(start, actions);
  expect(r.pending).toEqual([0, 0, 0]);
  const text = JSON.stringify(r.server);
  for (const s of r.songs) expect(JSON.stringify(s)).toBe(text);
  const errs = validate(r.server).diagnostics.filter((d) => d.severity === 'error');
  if (errs.length) throw new Error(errs.map((e) => `${e.code} ${e.path} ${e.message}`).join('\n'));
}

LiveDoc.verify = true;

describe('three users converge', () => {
  for (const [name, ops, runs] of [
    ['note ops', NOTE_OPS, 40],
    ['note and rhythm ops', [...NOTE_OPS, ...RHYTHM_OPS], 40],
    ['all ops', [...NOTE_OPS, ...RHYTHM_OPS, ...STRUCTURE_OPS], 40],
  ] as const) {
    for (const fx of fixtures) {
      test(`${name}: ${fx.name}`, () => {
        fc.assert(
          fc.property(fc.array(action([...ops]), { minLength: 5, maxLength: 60 }), (actions) => {
            try {
              check(fx.song, actions);
            } catch (e) {
              if (process.env.LIVE_DEBUG) console.error(String(e).slice(0, 600));
              throw e;
            }
          }),
          { numRuns: Number(process.env.LIVE_RUNS ?? runs), seed: Number(process.env.LIVE_SEED ?? 2212) },
        );
        // 40 random scenarios with LiveDoc.verify on (a full flatten and diff beside every patch): 0.3–1.4 s
        // each on a 4-core container, so bun's 5 s default fails on a slow or busy runner. The work is fixed
        // by the seed; the timeout only has to catch a hang. Speed is bench/perf-gate.ts's job.
      }, 60_000);
    }
  }
});

describe('one user sees exactly their edit', () => {
  test('a local edit shows as the editor made it', () => {
    const start = fixtures[0]!.song;
    const d = new LiveDoc(shareKeys(start), 0, { user: 'u' }, 'c');
    const t = d.song.tracks.find((x) => x.kind === 'guitar')!;
    const after = setFret(d.song, { trackId: t.id, bar: 0, beat: 0, string: 1 }, 7).song;
    d.edit(after);
    expect(JSON.stringify(d.song)).toBe(JSON.stringify(after));
  });
});
