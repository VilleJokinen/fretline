import { describe, expect, test } from 'bun:test';
import { drumAt, keyAt, laneOf, locate, type Song } from '@fretline/song-core';
import { EditorSession, songIsEmpty } from '../src/editor/editor.ts';
import { editCommandFor, type EditKey } from '../src/editor/keys.ts';

const k = (code: string, key = '', mods: Partial<EditKey> = {}): EditKey => ({
  code,
  key,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

function song(): Song {
  return {
    format: 'fretline.song',
    version: 1,
    meta: { title: 'T' },
    tempo: 120,
    timeSignature: [4, 4],
    tracks: [{ id: 'gtr', name: 'Guitar', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] }],
    sections: [{ id: 'a', name: 'A', bars: [{ tracks: { gtr: { beats: [{ d: 4, notes: [{ s: 6, f: 0 }], times: 4 }] } } }, {}] }],
  };
}
const beats = (s: Song, bar = 0) => s.sections[0]!.bars[bar]!.tracks!.gtr!.beats!;

describe('edit keymap', () => {
  test('layout-independent keys', () => {
    expect(editCommandFor(k('Digit7', '7'))).toEqual({ kind: 'digit', digit: 7 });
    expect(editCommandFor(k('Minus', '+'))).toEqual({ kind: 'longer' }); // Finnish "+" key
    expect(editCommandFor(k('Slash', '-'))).toEqual({ kind: 'shorter' });
    expect(editCommandFor(k('NumpadDecimal', ','))).toEqual({ kind: 'dot' });
    expect(editCommandFor(k('Digit3', '#', { altKey: true }))).toEqual({ kind: 'duration', d: 4 });
    expect(editCommandFor(k('KeyZ', 'z', { ctrlKey: true }))).toEqual({ kind: 'undo' });
    expect(editCommandFor(k('KeyZ', 'Z', { ctrlKey: true, shiftKey: true }))).toEqual({ kind: 'redo' });
    expect(editCommandFor(k('KeyP', 'p'))).toEqual({ kind: 'tech', token: 'pm' });
    expect(editCommandFor(k('Delete', 'Delete', { shiftKey: true }))).toEqual({ kind: 'deleteBeat' });
    expect(editCommandFor(k('KeyQ', 'q'))).toBeNull();
    expect(editCommandFor(k('Enter', 'Enter'))).toEqual({ kind: 'inspector' });
    expect(editCommandFor(k('Insert', 'Insert', { ctrlKey: true }))).toEqual({ kind: 'insertBar', where: 'before' });
    expect(editCommandFor(k('Insert', 'Insert', { ctrlKey: true, shiftKey: true }))).toEqual({ kind: 'insertBar', where: 'after' });
    expect(editCommandFor(k('Delete', 'Delete', { ctrlKey: true }))).toEqual({ kind: 'deleteBar' });
    expect(editCommandFor(k('ArrowRight', '', { shiftKey: true }))).toEqual({ kind: 'extend', move: 'nextBeat' });
    expect(editCommandFor(k('ArrowRight', '', { shiftKey: true, ctrlKey: true }))).toEqual({ kind: 'extend', move: 'nextBar' });
    expect(editCommandFor(k('KeyA', 'a', { ctrlKey: true }))).toEqual({ kind: 'selectAll' });
    expect(editCommandFor(k('KeyV', 'v', { ctrlKey: true }))).toEqual({ kind: 'paste' });
    expect(editCommandFor(k('KeyC', 'C', { ctrlKey: true, shiftKey: true }))).toEqual({ kind: 'askClaude' });
    expect(editCommandFor(k('ArrowUp', '', { ctrlKey: true }))).toEqual({ kind: 'transpose', semitones: 1 });
    expect(editCommandFor(k('ArrowDown', '', { ctrlKey: true, shiftKey: true }))).toEqual({ kind: 'transpose', semitones: -12 });
    expect(editCommandFor(k('ArrowUp', '', { altKey: true }))).toEqual({ kind: 'moveString', dir: -1 });
    expect(editCommandFor(k('KeyL', 'l', { ctrlKey: true }))).toEqual({ kind: 'loopSelection' });
    expect(editCommandFor(k('ArrowRight', '', { altKey: true }))).toEqual({ kind: 'move', move: 'nextBeat', hear: true });
    expect(editCommandFor(k('ArrowLeft', '', { altKey: true }))).toEqual({ kind: 'move', move: 'prevBeat', hear: true });
  });
});

/** A 4/4 song of empty bars: each bar is one generated whole rest. */
function empty(bars = 2): Song {
  return { ...song(), sections: [{ id: 'a', name: 'A', bars: Array.from({ length: bars }, () => ({})) }] };
}
const rhythm = (s: Song, bar = 0) =>
  (s.sections[0]!.bars[bar]!.tracks?.gtr?.beats ?? []).map(
    (b) => `${b.rest ? 'r' : (b.notes?.[0]?.f ?? '?')}/${b.d}${'.'.repeat(b.dots ?? 0)}`,
  );

describe('bend picker', () => {
  const key = (code: string, shiftKey = false): EditKey => ({ key: '', code, ctrlKey: false, metaKey: false, altKey: false, shiftKey });
  test('Shift+B opens the picker, B still cycles', () => {
    expect(editCommandFor(key('KeyB', true))).toEqual({ kind: 'bendPicker' });
    expect(editCommandFor(key('KeyB'))).toEqual({ kind: 'bend' });
  });

  test('the picker needs a note; a pick sets any bend the format has', () => {
    const ed = new EditorSession(empty(), 'gtr', { string: 2 });
    expect(ed.run({ kind: 'bendPicker' }).message).toContain('No note on string 2');
    ed.run({ kind: 'digit', digit: 7 }, 0);
    expect(ed.run({ kind: 'bendPicker' }).bendPicker).toBe(true);
    ed.run({ kind: 'setBend', bend: { type: 'prebend', amount: '1.5' } });
    const note = () => ed.song.sections[0]!.bars[0]!.tracks?.gtr?.beats?.[0]?.notes?.[0];
    expect(note()?.bend).toEqual({ type: 'prebend', amount: '1.5' });
    ed.run({ kind: 'setBend', bend: null });
    expect(note()?.bend).toBeUndefined();
  });
});

describe('removed notes flash', () => {
  test('lengthening a beat reports the notes it swallowed, where they were', () => {
    const ed = new EditorSession(empty(), 'gtr', { string: 1 });
    for (const f of [5, 7, 8, 9]) {
      ed.run({ kind: 'digit', digit: f }, 0);
      ed.run({ kind: 'move', move: 'nextBeat' });
    }
    ed.run({ kind: 'move', move: 'prevBar' });
    const out = ed.run({ kind: 'duration', d: 2 });
    expect(rhythm(ed.song)).toEqual(['5/2', '8/4', '9/4']);
    expect(out.removed).toEqual([{ bar: 0, beat: 1, string: 1, label: '7' }]);
  });

  test('a rest inserted before notes reports only the one pushed past the barline', () => {
    const ed = new EditorSession(empty(), 'gtr', { string: 1 });
    for (const f of [5, 7, 8, 9]) {
      ed.run({ kind: 'digit', digit: f }, 0);
      ed.run({ kind: 'move', move: 'nextBeat' });
    }
    ed.run({ kind: 'move', move: 'prevBar' });
    const out = ed.run({ kind: 'insertRest' });
    expect(rhythm(ed.song)).toEqual(['r/4', '5/4', '7/4', '8/4']);
    expect(out.removed).toEqual([{ bar: 0, beat: 3, string: 1, label: '9' }]);
  });

  test('a note typed in insert mode flashes the note it pushed past the barline', () => {
    const ed = new EditorSession(empty(), 'gtr', { string: 1 });
    for (const f of [5, 7, 8, 9]) {
      ed.run({ kind: 'digit', digit: f }, 0);
      ed.run({ kind: 'move', move: 'nextBeat' });
    }
    ed.run({ kind: 'move', move: 'prevBar' });
    ed.run({ kind: 'insertMode' });
    const out = ed.run({ kind: 'digit', digit: 3 }, 0);
    expect(out.removed).toEqual([{ bar: 0, beat: 3, string: 1, label: '9' }]);
  });

  test('edits that drop nothing report nothing', () => {
    const ed = new EditorSession(empty(), 'gtr', { string: 1 });
    expect(ed.run({ kind: 'digit', digit: 3 }, 0).removed).toBeUndefined();
  });
});

describe('fretboard entry', () => {
  test('a click puts the fret on that string at the pen length; again removes it', () => {
    const ed = new EditorSession(empty(), 'gtr', { string: 1 });
    ed.run({ kind: 'fretAt', string: 3, fret: 7 });
    expect(ed.caret.string).toBe(3);
    const beat = () => locate(ed.song, { ...ed.caret, beat: 0 }).beat;
    expect(beat().d).toBe(4);
    expect(beat().notes).toEqual([{ s: 3, f: 7 }]);
    ed.run({ kind: 'fretAt', string: 2, fret: 5 });
    expect(beat().notes?.map((n) => [n.s, n.f])).toEqual([
      [2, 5],
      [3, 7],
    ]);
    ed.run({ kind: 'fretAt', string: 2, fret: 5 });
    expect(beat().notes).toEqual([{ s: 3, f: 7 }]);
  });
});

describe('insert mode', () => {
  const four = () => {
    const ed = new EditorSession(empty(), 'gtr', { string: 1 });
    for (const f of [5, 7, 8, 9]) {
      ed.run({ kind: 'digit', digit: f }, 0);
      ed.run({ kind: 'move', move: 'nextBeat' });
    }
    ed.run({ kind: 'move', move: 'prevBar' });
    return ed;
  };

  test('off by default: typing on a note overwrites it', () => {
    const ed = four();
    expect(ed.insertMode).toBe(false);
    ed.run({ kind: 'digit', digit: 3 }, 0);
    expect(rhythm(ed.song)).toEqual(['3/4', '7/4', '8/4', '9/4']);
  });

  test('on: typing on a note inserts a beat, the barline cuts the overflow, a chord stays on the new beat', () => {
    const ed = four();
    expect(ed.run({ kind: 'insertMode' }).message).toContain('Insert mode');
    const out = ed.run({ kind: 'digit', digit: 3 }, 0);
    expect(rhythm(ed.song)).toEqual(['3/4', '5/4', '7/4', '8/4']);
    expect(out.message).toContain('Removed 1 note');
    ed.run({ kind: 'move', move: 'stringDown' });
    ed.run({ kind: 'digit', digit: 2 }, 1000);
    const beats = ed.song.sections[0]!.bars[0]!.tracks?.gtr?.beats;
    expect(beats?.length).toBe(4);
    expect(beats?.[0]?.notes?.map((n) => n.f)).toEqual([3, 2]);
    ed.run({ kind: 'undo' });
    ed.run({ kind: 'undo' });
    expect(rhythm(ed.song)).toEqual(['5/4', '7/4', '8/4', '9/4']);
  });

  test('on: typing on a rest fills it, and two digits make one fret', () => {
    const ed = new EditorSession(empty(), 'gtr', { string: 1 });
    ed.run({ kind: 'insertMode' });
    ed.run({ kind: 'digit', digit: 1 }, 0);
    ed.run({ kind: 'digit', digit: 2 }, 100);
    expect(rhythm(ed.song)).toEqual(['12/4', 'r/2', 'r/4']);
  });
});

describe('pen length', () => {
  test('frets typed into an empty bar are quarters, and → walks the new rests', () => {
    const ed = new EditorSession(empty(), 'gtr', { string: 1 });
    for (const f of [5, 7, 8, 5]) {
      ed.run({ kind: 'digit', digit: f }, 0);
      ed.run({ kind: 'move', move: 'nextBeat' });
    }
    expect(rhythm(ed.song)).toEqual(['5/4', '7/4', '8/4', '5/4']);
    expect(ed.caret.bar).toBe(1);
  });

  test('a length key sets the pen; a typed note is one undo step', () => {
    const ed = new EditorSession(empty(), 'gtr', { string: 1 });
    ed.run({ kind: 'duration', d: 8 });
    expect(ed.pen).toEqual({ d: 8, dots: 0 });
    ed.run({ kind: 'move', move: 'nextBeat' });
    ed.run({ kind: 'digit', digit: 3 }, 0);
    expect(rhythm(ed.song).slice(0, 3)).toEqual(['r/8', '3/8', 'r/2']);
    ed.run({ kind: 'undo' });
    expect(rhythm(ed.song).every((b) => b.startsWith('r/'))).toBe(true);
  });

  test('two digits on a rest still make one fret', () => {
    const ed = new EditorSession(empty(), 'gtr', { string: 1 });
    ed.run({ kind: 'digit', digit: 1 }, 0);
    ed.run({ kind: 'digit', digit: 2 }, 100);
    expect(rhythm(ed.song)[0]).toBe('12/4');
    ed.run({ kind: 'undo' });
    expect(rhythm(ed.song)).toEqual([]);
  });

  test('typing on a note adopts its length; a shorter rest grows only over rests', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'duration', d: 2 });
    expect(ed.pen).toEqual({ d: 2, dots: 0 });
    // Bar 0 is now ½ note, ¼ note, ¼ note. Typing on the ¼ note takes its length as the pen.
    ed.run({ kind: 'move', move: 'nextBeat' });
    ed.run({ kind: 'digit', digit: 3 }, 0);
    expect(ed.pen).toEqual({ d: 4, dots: 0 });
    // A ½ pen on a ¼ rest followed by a note: the rest keeps its length (no note is eaten).
    ed.run({ kind: 'rest' });
    ed.run({ kind: 'duration', d: 2 });
    expect(rhythm(ed.song)).toEqual(['0/2', 'r/2']);
  });
});

describe('editor session', () => {
  test('two digits within the window make one fret and one undo step', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'digit', digit: 1 }, 1000);
    ed.run({ kind: 'digit', digit: 2 }, 1300);
    expect(beats(ed.song)[0]!.notes).toEqual([{ s: 6, f: 12 }]);
    ed.run({ kind: 'digit', digit: 3 }, 1400); // 123 > 24: a new fret
    expect(beats(ed.song)[0]!.notes).toEqual([{ s: 6, f: 3 }]);
    ed.run({ kind: 'undo' });
    expect(beats(ed.song)[0]!.notes).toEqual([{ s: 6, f: 12 }]);
    ed.run({ kind: 'undo' });
    expect(beats(ed.song)).toEqual(song().sections[0]!.bars[0]!.tracks!.gtr!.beats!);
  });

  test('digits far apart are two frets', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'digit', digit: 1 }, 0);
    ed.run({ kind: 'digit', digit: 2 }, 5000);
    expect(beats(ed.song)[0]!.notes![0]!.f).toBe(2);
  });

  test('duration keys keep the bar full and moving off the song is a no-op', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    const out = ed.run({ kind: 'longer' });
    expect(beats(ed.song).map((b) => b.d)).toEqual([2, 4, 4]);
    expect(out.message).toContain('Removed 1 note');
    ed.run({ kind: 'move', move: 'nextBar' });
    expect(ed.caret.bar).toBe(1);
    expect(ed.run({ kind: 'move', move: 'nextBar' }).caretMoved).toBe(false);
  });

  test('→ on the last beat of the song adds a bar; one undo removes it', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6, bar: 1 });
    expect(ed.run({ kind: 'move', move: 'prevBeat' }).caretMoved).toBe(true);
    ed.run({ kind: 'move', move: 'nextBeat' });
    expect(ed.caret.bar).toBe(1);
    const out = ed.run({ kind: 'move', move: 'nextBeat' });
    expect(out.changedFrom).not.toBeNull();
    expect(ed.song.sections[0]!.bars.length).toBe(3);
    expect(ed.caret).toMatchObject({ bar: 2, beat: 0, string: 6 });
    ed.run({ kind: 'undo' });
    expect(ed.song.sections[0]!.bars.length).toBe(2);
    expect(ed.caret.bar).toBe(1);
  });

  test('beat properties: set, clear, one undo step each; a rest refuses pick', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    expect(ed.run({ kind: 'inspector' })).toMatchObject({ inspector: true, changedFrom: null });
    ed.run({ kind: 'beatProps', props: { chord: 'E5', pick: 'down' } });
    expect(beats(ed.song)[0]).toMatchObject({ d: 4, chord: 'E5', pick: 'down' });
    // The beat had times: 4, so the edited copy was split off and only it carries the chord.
    expect(beats(ed.song)[1]).not.toHaveProperty('chord');
    ed.run({ kind: 'beatProps', props: { pick: undefined } });
    expect(beats(ed.song)[0]).not.toHaveProperty('pick');
    ed.run({ kind: 'undo' });
    expect(beats(ed.song)[0]!.pick).toBe('down');
    ed.run({ kind: 'move', move: 'nextBar' });
    expect(ed.run({ kind: 'beatProps', props: { pick: 'up' } }).message).toMatch(/rest/);
  });

  test('bar ops: insert, meter change, delete with a message; each one undo step', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'insertBar', where: 'after' });
    expect(ed.song.sections[0]!.bars).toHaveLength(3);
    expect(ed.caret.bar).toBe(1);
    ed.run({ kind: 'move', move: 'prevBar' });
    const out = ed.run({ kind: 'timeSignature', ts: [2, 4] });
    expect(out.changedFrom).toBe(0);
    expect(out.message).toMatch(/Removed 2 notes/);
    expect(ed.run({ kind: 'deleteBar' }).message).toMatch(/Deleted a bar with 2 notes/);
    expect(ed.song.sections[0]!.bars).toHaveLength(2);
    ed.run({ kind: 'undo' });
    ed.run({ kind: 'undo' });
    ed.run({ kind: 'undo' });
    expect(ed.song).toEqual(song());
  });

  test('section ops: add, rename, remove; undo restores', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'addSection' });
    expect(ed.song.sections.map((x) => x.id)).toEqual(['a', 'section']);
    expect(ed.caret.bar).toBe(2);
    ed.run({ kind: 'renameSection', name: 'Outro' });
    expect(ed.song.sections[1]!.name).toBe('Outro');
    expect(ed.run({ kind: 'moveSection', dir: 1 }).message).toMatch(/last section/);
    ed.run({ kind: 'move', move: 'prevBar' });
    ed.run({ kind: 'move', move: 'prevBar' });
    expect(ed.run({ kind: 'removeSection' }).message).toMatch(/Removed a section with 4 notes/);
    expect(ed.song.sections.map((x) => x.id)).toEqual(['section']);
    ed.run({ kind: 'undo' });
    ed.run({ kind: 'undo' });
    ed.run({ kind: 'undo' });
    expect(ed.song).toEqual(song());
  });

  test('track ops: add moves the caret to the new track; the edited track can’t be removed; undo', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'addTrack', trackKind: 'bass' });
    expect(ed.song.tracks.map((t) => t.id)).toEqual(['gtr', 'bass']);
    expect(ed.caret).toMatchObject({ trackId: 'bass', string: 1, beat: 0 });
    expect(ed.run({ kind: 'removeTrack', trackId: 'bass' }).message).toMatch(/Switch to another track/);
    expect(ed.run({ kind: 'editTrack', trackId: 'gtr' }).caretMoved).toBe(true);
    ed.run({ kind: 'removeTrack', trackId: 'bass' });
    expect(ed.song.tracks).toHaveLength(1);
    ed.run({ kind: 'undo' });
    ed.run({ kind: 'undo' });
    expect(ed.song).toEqual(song());
  });

  test('switching tracks returns the caret to where it was on each track (docs/27)', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'addTrack', trackKind: 'bass' });
    ed.run({ kind: 'move', move: 'nextBar' });
    ed.run({ kind: 'move', move: 'stringDown' });
    const onBass = { ...ed.caret };
    ed.run({ kind: 'editTrack', trackId: 'gtr' });
    ed.run({ kind: 'move', move: 'stringDown' });
    const onGtr = { ...ed.caret };
    ed.run({ kind: 'editTrack', trackId: 'bass' });
    expect(ed.caret).toEqual(onBass);
    ed.run({ kind: 'editTrack', trackId: 'gtr' });
    expect(ed.caret).toEqual(onGtr);
  });

  test('when the edited track disappears, the caret moves to the track in its place', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'addTrack', trackKind: 'bass' });
    const withoutBass = { ...ed.song, tracks: ed.song.tracks.filter((t) => t.id !== 'bass') };
    ed.replaceSong(withoutBass);
    expect(ed.caret).toMatchObject({ trackId: 'gtr', string: 1, beat: 0 });
    ed.run({ kind: 'addTrack', trackKind: 'bass' });
    ed.adopt({ ...ed.song, tracks: ed.song.tracks.filter((t) => t.id !== 'bass') });
    expect(ed.caret.trackId).toBe('gtr');
  });

  test('drums: a piece of the kit moves the caret to its lane and toggles its hit; other tracks have none', () => {
    const ed = new EditorSession(song(), 'gtr');
    expect(ed.run({ kind: 'drumAt', piece: 'kick' }).message).toBe('Only a drum track has a kit.');
    ed.run({ kind: 'addTrack', trackKind: 'drums' });
    const hits = () => ed.song.sections[0]!.bars[0]!.tracks!.drums?.beats?.[0]!.drums;
    ed.run({ kind: 'drumAt', piece: 'kick' });
    ed.run({ kind: 'drumAt', piece: 'crash' });
    expect(hits()).toEqual(['crash', 'kick']);
    expect(drumAt(ed.caret)).toBe('crash');
    ed.run({ kind: 'drumAt', piece: 'kick' });
    expect(hits()).toEqual(['crash']);
    ed.run({ kind: 'undo' });
    expect(hits()).toEqual(['crash', 'kick']);
  });

  test('drums: add a drum track, type hits on lanes, accent, delete, undo', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'addTrack', trackKind: 'drums' });
    expect(ed.caret).toMatchObject({ trackId: 'drums', string: laneOf('snare'), beat: 0 });
    ed.run({ kind: 'dead' }); // X: snare
    ed.run({ kind: 'move', move: 'stringDown' }); // snare rim
    ed.run({ kind: 'move', move: 'stringDown' }); // mid tom
    for (let i = 0; i < 3; i++) ed.run({ kind: 'move', move: 'stringDown' }); // kick
    expect(drumAt(ed.caret)).toBe('kick');
    ed.run({ kind: 'digit', digit: 1 }, 0);
    ed.run({ kind: 'tech', token: 'ac' });
    const drumBeats = () => ed.song.sections[0]!.bars[0]!.tracks!.drums!.beats!;
    // The first hit took the pen's length (a quarter) from the whole-bar rest.
    expect(drumBeats()[0]).toEqual({ d: 4, drums: ['snare', 'kick'], accent: true });
    expect(ed.run({ kind: 'tech', token: 'pm' }).message).toMatch(/accent/);
    expect(ed.run({ kind: 'bend' }).message).toMatch(/bent/);
    expect(ed.run({ kind: 'transpose', semitones: 1 }).message).toMatch(/no pitch/);
    ed.run({ kind: 'deleteNote' });
    expect(drumBeats()[0]).toEqual({ d: 4, drums: ['snare'], accent: true });
    // Back to the guitar: the caret goes to string 1; back to drums: where it was (the kick lane).
    ed.run({ kind: 'editTrack', trackId: 'gtr' });
    expect(ed.caret).toMatchObject({ trackId: 'gtr', string: 1 });
    ed.run({ kind: 'editTrack', trackId: 'drums' });
    expect(drumAt(ed.caret)).toBe('kick');
    for (let i = 0; i < 5; i++) ed.run({ kind: 'undo' });
    expect(ed.song).toEqual(song());
  });

  test('keys: add a keys track, toggle notes on rows, transpose, undo', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'addTrack', trackKind: 'keys' });
    expect(keyAt(ed.caret)).toBe('C4');
    ed.run({ kind: 'dead' });
    for (let i = 0; i < 7; i++) ed.run({ kind: 'move', move: 'stringUp' });
    expect(keyAt(ed.caret)).toBe('G4');
    ed.run({ kind: 'digit', digit: 0 }, 0);
    const keyBeats = () => ed.song.sections[0]!.bars[0]!.tracks!.keys!.beats!;
    expect(keyBeats()[0]!.pitches).toEqual(['C4', 'G4']);
    ed.run({ kind: 'transpose', semitones: 1 });
    expect(keyBeats()[0]!.pitches).toEqual(['C4', 'G#4']);
    expect(keyAt(ed.caret)).toBe('G#4');
    expect(ed.run({ kind: 'moveString', dir: 1 }).message).toMatch(/no strings/);
    ed.run({ kind: 'deleteNote' });
    expect(keyBeats()[0]!.pitches).toEqual(['C4']);
    for (let i = 0; i < 5; i++) ed.run({ kind: 'undo' });
    expect(ed.song).toEqual(song());
  });

  test('an impossible edit reports a message instead of throwing', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    expect(ed.run({ kind: 'tie' }).message).toMatch(/Nothing to tie/);
    expect(ed.run({ kind: 'exit' }).exit).toBe(true);
  });

  test('selection: Shift+arrows select, copy and paste into the next bar, Delete clears, one undo step each', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'digit', digit: 3 }, 0);
    ed.run({ kind: 'extend', move: 'nextBeat' });
    expect(ed.selection()).toEqual({ trackId: 'gtr', from: { bar: 0, beat: 0 }, to: { bar: 0, beat: 1 } });
    expect(ed.run({ kind: 'copy' }).message).toBe('Copied 2 beats.');
    expect(ed.selection()).not.toBeNull(); // copy keeps the selection
    ed.run({ kind: 'move', move: 'nextBar' });
    expect(ed.selection()).toBeNull(); // a plain move drops it
    ed.run({ kind: 'paste' });
    expect(
      beats(ed.song, 1)
        .slice(0, 2)
        .map((b) => b.notes),
    ).toEqual([[{ s: 6, f: 3 }], [{ s: 6, f: 0 }]]);
    ed.run({ kind: 'selectAll' });
    expect(ed.selection()).toEqual({ trackId: 'gtr', from: { bar: 1, beat: 0 }, to: { bar: 1, beat: ed.selection()!.to.beat } });
    ed.run({ kind: 'deleteNote' });
    expect(ed.selection()).toBeNull();
    expect(beats(ed.song, 1).every((b) => !b.notes?.length)).toBe(true);
    ed.run({ kind: 'undo' });
    expect(beats(ed.song, 1)[0]!.notes).toEqual([{ s: 6, f: 3 }]);
  });

  test('selection: Esc clears it before leaving edit mode', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'selectAll' });
    expect(ed.run({ kind: 'exit' }).exit).toBeUndefined();
    expect(ed.selection()).toBeNull();
    expect(ed.run({ kind: 'exit' }).exit).toBe(true);
  });

  test('transpose: repeated presses are one undo step; Alt+arrows move the note a string; loop reports bars', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'transpose', semitones: 1 });
    ed.run({ kind: 'transpose', semitones: 1 });
    expect(beats(ed.song)[0]!.notes).toEqual([{ s: 6, f: 2 }]);
    ed.run({ kind: 'undo' });
    expect(beats(ed.song)[0]!.notes).toEqual([{ s: 6, f: 0 }]);
    ed.run({ kind: 'transpose', semitones: 5 }); // A2 on string 6...
    ed.run({ kind: 'moveString', dir: -1 }); // ...is open string 5
    expect(beats(ed.song)[0]!.notes).toEqual([{ s: 5, f: 0 }]);
    expect(ed.caret.string).toBe(5);
    expect(ed.run({ kind: 'moveString', dir: -1 }).message).toMatch(/can't play/);
    ed.run({ kind: 'extend', move: 'nextBar' });
    expect(ed.run({ kind: 'loopSelection' }).loop).toEqual([0, 1]);
    expect(ed.selection()).not.toBeNull();
  });
});

describe('songIsEmpty', () => {
  const blank = (): Song => ({ ...song(), sections: [{ id: 'a', name: 'A', bars: [{}, {}] }] });
  test('a song of empty bars is empty; one note anywhere (patterns too) is not', () => {
    expect(songIsEmpty(blank())).toBe(true);
    expect(songIsEmpty(song())).toBe(false);
    const withPattern = { ...blank(), patterns: { p: { beats: [{ d: 1, notes: [{ s: 1, f: 0 }] }] } } } as unknown as Song;
    expect(songIsEmpty(withPattern)).toBe(false);
  });
});
