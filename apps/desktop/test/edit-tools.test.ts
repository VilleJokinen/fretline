import { describe, expect, test } from 'bun:test';
import type { DrumPiece } from '@fretline/song-core';
import type { EditInfo } from '../src/app.svelte.ts';
import { caretWords, stringName } from '../src/editor/caretWords.ts';
import { fitting, LENGTHS, nextLength, tool, toolsFor } from '../src/editor/tools.ts';

/** Fret 5 on the D string, an eighth, palm muted. */
const at = (over: Partial<EditInfo> = {}) =>
  ({
    bar: 1,
    beat: 1,
    beats: 8,
    string: 4,
    fret: 5,
    d: 8,
    dots: 0,
    rest: false,
    triplet: false,
    tie: false,
    tech: new Set(['pm']),
    ...over,
  }) as EditInfo;
const words = (tools: { word: string }[]) => tools.map((t) => t.word);

describe('the editor’s toolbar', () => {
  test('a guitar has its techniques, in the order in which they fold from the right', () => {
    const { fold, more } = toolsFor(at());
    expect(words(fold)).toEqual(['Tie', 'Bend', 'Palm mute', 'Hammer-on', 'Slide', 'Vibrato', 'Let ring', 'Ghost', 'Harmonic', 'Accent']);
    expect(more).toEqual([]);
    expect(words(fold.filter((t) => t.on))).toEqual(['Palm mute']);
    // At 1024 px four are under More, at 1280 none.
    expect(words(fold.slice(fitting(1024, fold.length)))).toEqual(['Let ring', 'Ghost', 'Harmonic', 'Accent']);
    expect(fitting(1280, fold.length)).toBe(10);
    expect([fitting(600, 10), fitting(320, 10)]).toEqual([0, 0]);
  });

  test('with no note at the caret there is nothing to put a technique on', () => {
    expect(toolsFor(at({ fret: null })).fold.every((t) => t.off)).toBe(true);
    // A dead note takes a tie but no bend.
    expect(words(toolsFor(at({ fret: 'x' })).fold.filter((t) => t.off))).toEqual(['Bend']);
    expect(toolsFor(null).fold.every((t) => t.off)).toBe(true);
  });

  test('drums have the kit by name, with X on the piece the caret is on; keys have Note', () => {
    const drums = { piece: 'snare' as DrumPiece, lane: 'Snare', hit: true, hits: new Set<DrumPiece>(['snare', 'kick']), accent: true };
    const { fold, more } = toolsFor(at({ drums }));
    expect(words(fold.filter((t) => t.on)).sort()).toEqual(['Accent', 'Kick', 'Snare']);
    expect(fold.filter((t) => t.keys === 'X').map((t) => t.word)).toEqual(['Snare']);
    expect(words(fold)).not.toContain('Palm mute');
    // Every piece of the kit is somewhere, once.
    expect(new Set([...fold, ...more].map((t) => t.glyph)).size).toBe(18);
    expect(more.length).toBeGreaterThan(0);
    expect(words(toolsFor(at({ keys: { pitch: 'C4', hit: false } } as Partial<EditInfo>)).fold)).toEqual(['Note']);
  });

  test('lengths, Rest, Undo and Redo take word, name and keys from the table of commands', () => {
    expect(LENGTHS.map((d) => tool({ kind: 'duration', d }, '', false).word)).toEqual(['1', '1/2', '1/4', '1/8', '1/16', '1/32', '1/64']);
    expect(tool({ kind: 'rest' }, 'rest', false)).toMatchObject({ word: 'Rest', keys: 'R' });
    expect(tool({ kind: 'undo' }, 'undo', false)).toMatchObject({ word: 'Undo', keys: 'Ctrl+Z' });
  });

  test('the length that is on is the one a note typed now gets', () => {
    const pen = { d: 4, dots: 1 };
    expect(nextLength(at(), pen, false)).toEqual({ d: 8, dots: 0 });
    // On a rest, and where typing inserts, it is the pen's.
    expect(nextLength(at({ rest: true }), pen, false)).toEqual(pen);
    expect(nextLength(at(), pen, true)).toEqual(pen);
    // A rest of a triplet keeps its place in it.
    expect(nextLength(at({ rest: true, triplet: true }), pen, false)).toEqual({ d: 8, dots: 0 });
    expect(nextLength(null, pen, false)).toEqual(pen);
  });
});

describe('where the caret is, in words', () => {
  const E = ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'];
  test('strings by their note; the same note twice is high and low', () => {
    expect([1, 2, 6].map((s) => stringName(E, s))).toEqual(['High E string', 'B string', 'Low E string']);
    expect(stringName(['C#4', 'G#3', 'E3', 'B2', 'F#2', 'B1'], 1)).toBe('C# string');
    // Drop D has three.
    const twice = ['D4', 'A3', 'F3', 'D3', 'A2', 'D2'];
    expect([1, 4, 6].map((s) => stringName(twice, s))).toEqual(['High D string', 'D string 4', 'Low D string']);
    expect(stringName(undefined, 3)).toBe('String 3');
  });

  test('and what is there', () => {
    expect(caretWords(at(), E)).toBe('D string, fret 5');
    expect(caretWords(at({ fret: null }), E)).toBe('D string, empty');
    expect(caretWords(at({ fret: 'x' }), E)).toBe('D string, dead note');
    expect(caretWords(at({ keys: { pitch: 'F4', hit: true } } as Partial<EditInfo>), undefined)).toBe('F4, on');
  });
});
