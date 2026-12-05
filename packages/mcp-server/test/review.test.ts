import { describe, expect, test } from 'bun:test';
import type { Song } from '@fretline/song-core';
import { reviewSong } from '../src/review.ts';
import { fixture } from './helpers.ts';

/** A 4/4 song: guitar, bass and drums, sections built from one-bar track contents. */
function song(sections: { id: string; name: string; bars: Record<string, unknown>[]; repeat?: number }[], arrangement?: string[]): Song {
  return {
    format: 'fretline.song',
    version: 1,
    meta: { title: 'T', author: 'claude', license: 'original' },
    tempo: 120,
    timeSignature: [4, 4],
    key: 'E',
    tracks: [
      { id: 'gtr', name: 'Guitar', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] },
      { id: 'bass', name: 'Bass', kind: 'bass', tuning: ['G2', 'D2', 'A1', 'E1'] },
      { id: 'drums', name: 'Drums', kind: 'drums' },
    ],
    sections: sections.map((s) => ({ ...s, bars: s.bars.map((tracks) => ({ tracks })) })),
    ...(arrangement ? { arrangement } : {}),
  } as Song;
}

const chug = { beats: [{ d: 8, notes: [{ s: 6, f: 0, tech: ['pm'] }], times: 8 }] };
const offKick = {
  beats: [
    { d: 8, rest: true },
    { d: 8, drums: ['kick'] },
    { d: 8, rest: true },
    { d: 8, drums: ['kick'] },
    { d: 2, drums: ['snare'] },
  ],
};
const onKick = {
  beats: [
    { d: 8, drums: ['kick', 'crash'] },
    { d: 8, drums: ['kick'], times: 7 },
  ],
};
const bassE = { beats: [{ d: 1, notes: [{ s: 4, f: 0 }] }] };
const endBar = {
  gtr: {
    beats: [
      {
        d: 1,
        notes: [
          { s: 6, f: 0, tech: ['lr'] },
          { s: 5, f: 2 },
        ],
      },
    ],
  },
  bass: bassE,
  drums: { beats: [{ d: 1, drums: ['kick', 'crash'] }] },
};

describe('reviewSong', () => {
  test('renders grids with pitch names and section facts', () => {
    const r = reviewSong(song([{ id: 'a', name: 'Riff', bars: [{ gtr: chug, bass: bassE, drums: onKick }, endBar] }]));
    expect(r.text).toContain('## Riff (a)');
    expect(r.text).toContain('|m-m- m-m- m-m- m-m-|');
    expect(r.text).toContain('top: E2');
    expect(r.text).toContain('bass: E1');
    expect(r.text).toMatch(/drums\.K\s+\|x\.x\./);
    expect(r.text).toContain('100 % of guitar chord/chug hits land on a kick');
    expect(r.flags).toEqual([]);
  });

  test('flags a riff without kicks, verbatim repeats, and a smaller chorus', () => {
    const verse = { id: 'verse', name: 'Verse', bars: [{ gtr: chug, bass: bassE, drums: offKick }] };
    const chorus = {
      id: 'chorus',
      name: 'Chorus',
      bars: [
        {
          gtr: {
            beats: [
              {
                d: 1,
                notes: [
                  { s: 6, f: 0 },
                  { s: 5, f: 2 },
                ],
              },
            ],
          },
          bass: bassE,
          drums: offKick,
        },
      ],
    };
    const r = reviewSong(song([verse, chorus], ['verse', 'chorus', 'verse', 'chorus', 'verse', 'chorus']));
    const kinds = r.flags.map((f) => f.kind);
    expect(kinds).toContain('kick-lock');
    expect(kinds).toContain('repetition');
    expect(kinds).toContain('chorus-lift');
    expect(kinds).toContain('transitions');
  });

  test('flags a bass note outside the chord where the chord starts', () => {
    const gtr = {
      beats: [
        {
          d: 1,
          chord: 'A5',
          notes: [
            { s: 5, f: 0 },
            { s: 4, f: 2 },
          ],
        },
      ],
    };
    const r = reviewSong(
      song([{ id: 'a', name: 'A', bars: [{ gtr, bass: { beats: [{ d: 1, notes: [{ s: 4, f: 1 }] }] }, drums: onKick }, endBar] }]),
    );
    expect(r.flags.map((f) => f.kind)).toContain('bass-chords');
  });

  test('flags straight drums under triplets', () => {
    const gtr = { beats: [{ d: 8, tuplet: [3, 2], notes: [{ s: 3, f: 2 }], times: 12 }] };
    const r = reviewSong(song([{ id: 'a', name: 'A', bars: [{ gtr, bass: bassE, drums: onKick }, endBar] }]));
    expect(r.flags.map((f) => f.kind)).toContain('subdivision');
    expect(r.text).toContain('[triplet grid]');
  });

  test('exercises may loop and repeat', () => {
    const s = song([{ id: 'a', name: 'A', repeat: 4, bars: [{ gtr: chug, bass: bassE, drums: onKick }] }], ['a', 'a', 'a']);
    s.meta.tags = ['exercise'];
    expect(reviewSong(s).flags.map((f) => f.kind)).not.toContain('repetition');
  });

  test('every valid fixture reviews without throwing', () => {
    for (const name of ['minimal', 'riff-drop-c-sharp', 'claude-m0-three-section-song', 'claude-m0-speed-exercise', 'all-techniques']) {
      expect(reviewSong(fixture(`valid/${name}.json`)).text.length).toBeGreaterThan(100);
    }
  });
});
