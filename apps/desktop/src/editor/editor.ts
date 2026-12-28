/**
 * Edit-mode session for one song: the working copy, the caret, undo history and the keyboard
 * commands that drive song-core's edit ops. Plain TypeScript (no runes) so it is unit-testable;
 * the App mirrors `song` and `caret` into reactive state after each command.
 */
import {
  clampCaret,
  cycleBend,
  setBend,
  deleteBeat,
  deleteNote,
  EditError,
  EditHistory,
  insertRest,
  locate,
  makeRest,
  moveCaret,
  setDuration,
  setFret,
  beatUnits,
  setBeatProps,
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
  addTrack,
  partNameAt,
  removeTrack,
  setTrackProps,
  setSongInfo,
  setSongTempo,
  setSongTimeSignature,
  retuneTrack,
  type TrackResult,
  rangeOf,
  copyRange,
  clearRange,
  pasteClip,
  duplicateRange,
  selectAround,
  rangeBeats,
  transpose,
  moveToString,
  toggleDrum,
  removeDrum,
  toggleDrumFlag,
  DEFAULT_DRUM_LANE,
  DRUM_LANES,
  DEFAULT_KEYS_ROW,
  togglePitch,
  removePitch,
  type Clip,
  type Range,
  setTuplet,
  toggleTechniqueRange,
  toggleTie,
  type Caret,
  type EditResult,
  type Song,
  type Track,
} from '@fretline/song-core';
import { TWO_DIGIT_MS, type EditCommand } from './keys.ts';
import { removedNotes, type RemovedNote } from './removed.ts';

export interface Outcome {
  /** The song changed: re-render from this written bar. */
  changedFrom: number | null;
  /** The caret moved (or the song changed). */
  caretMoved: boolean;
  /** Something to tell the user: an edit that couldn't be done, or notes that were removed. */
  message?: string;
  /** Notes a rhythm edit pushed out, where they were before it: flashed red on the score. */
  removed?: RemovedNote[];
  /** Exit edit mode. */
  exit?: boolean;
  /** Copy a prompt asking Claude about the selection. */
  ask?: boolean;
  /** Loop these written bars (first, last). */
  loop?: [number, number];
  /** `message` is about something taken away: Undo stands beside it. */
  takesBack?: boolean;
  /** Show or hide the details. */
  inspector?: boolean;
  /** Show or hide the bend picker. */
  bendPicker?: boolean;
}

const NONE: Outcome = { changedFrom: null, caretMoved: false };
const takesBack = (o: Outcome): Outcome => ({ ...o, takesBack: true });

/**
 * Same JSON value. Edits copy only the path they change (updateIn), so unchanged parts are the same
 * objects and this stops at them: it costs about the size of what the edit touched.
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) {
    if (!Object.hasOwn(b, k) || !sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  }
  return true;
}

/** Copied beats, shared by every song's session so a copy can be pasted into another song. */
let clipboard: Clip | null = null;
export const clearClipboard = () => {
  clipboard = null;
};

/** Commands that keep the selection: everything else clears it first. */
const KEEPS_SELECTION = new Set<EditCommand['kind']>([
  'extend',
  'selectAll',
  'copy',
  'transpose',
  'tech',
  'moveString',
  'loopSelection',
  'askClaude',
  'harmonize',
  'inspector',
  'beatProps',
  'barTempo',
  'barMarker',
  'renameSection',
  'sectionRepeat',
  'trackProps',
  'songInfo',
  'songTempo',
  'songTimeSignature',
]);
/** Commands that act on the selection when there is one. */
const USES_SELECTION = new Set<EditCommand['kind']>(['copy', 'cut', 'paste', 'duplicateSelection', 'deleteNote', 'deleteBeat', 'exit']);

const beats = (n: number) => `${n} beat${n === 1 ? '' : 's'}`;

const sameCaret = (a: Caret, b: Caret) => a.trackId === b.trackId && a.bar === b.bar && a.beat === b.beat && a.string === b.string;

export class EditorSession {
  song: Song;
  caret: Caret;
  readonly history = new EditHistory();
  private digit: { value: number; at: number; caret: Caret } | null = null;
  /** The other end of the selection; null when nothing is selected. */
  anchor: Caret | null = null;
  /**
   * The pen: the length the next note typed on a rest gets (Guitar Pro fills a bar with the
   * previous note value). Set by the length keys and by typing on a note; a quarter to start.
   */
  pen: { d: number; dots: number } = { d: 4, dots: 0 };
  /**
   * Insert mode (docs/20 item 12, off by default): a note typed on a beat that already sounds goes
   * on a new beat before it, and the rest of the bar moves along (the barline cuts what overflows).
   * Typing more notes on the new beat builds a chord there.
   */
  insertMode = false;
  /** The beat the last note was typed on, so a chord's second note doesn't insert another beat. */
  private lastEntry: string | null = null;

  /** The selected range, or null. */
  selection(): Range | null {
    return this.anchor ? rangeOf(this.anchor, this.caret) : null;
  }

  get hasClip(): boolean {
    return clipboard !== null;
  }

  /** Where the caret was on each other track, so switching back returns there (docs/27). */
  private trackCarets = new Map<string, Caret>();

  constructor(song: Song, trackId: string, caret?: Partial<Caret>) {
    this.song = song;
    const string = startRow(song.tracks.find((t) => t.id === trackId)?.kind);
    this.caret = clampCaret(song, { trackId, bar: 0, beat: 0, string, ...caret });
  }

  /** The caret's track is a drum track: rows are drum pieces, and hits replace frets. */
  get onDrums(): boolean {
    return this.kind === 'drums';
  }

  /** The kind of the caret's track. */
  get kind(): Track['kind'] | undefined {
    return this.song.tracks.find((t) => t.id === this.caret.trackId)?.kind;
  }

  /** Shift+click: select from the current caret (or the existing anchor) to here. */
  extendTo(caret: Caret): boolean {
    const c = clampCaret(this.song, { ...caret, trackId: this.caret.trackId });
    this.digit = null;
    this.history.seal();
    this.anchor ??= this.caret;
    this.caret = c;
    return true;
  }

  /** Put the caret somewhere (a click). */
  place(caret: Caret): boolean {
    const c = clampCaret(this.song, caret);
    this.digit = null;
    this.history.seal();
    this.anchor = null;
    if (sameCaret(c, this.caret)) return false;
    this.caret = c;
    return true;
  }

  /**
   * Take a new version of the song that keeps the editor's own steps meaningful: a shared song
   * after a bandmate's change, or after the editor's own edit came back from the live model. Undo
   * history stays (shared songs undo by diff, see App.sharedUndo); the caret is the caller's.
   */
  adopt(song: Song, caret: Caret = this.caret, keepDigit = false): void {
    const old = this.song;
    this.song = song;
    this.caret = clampCaret(song, onTrackOf(old, song, caret));
    if (this.anchor) this.anchor = this.anchor.trackId === this.caret.trackId ? clampCaret(song, this.anchor) : null;
    // After our own edit the caret didn't move, so a second digit can still join the first.
    if (!keepDigit || !this.digit || !sameCaret(this.digit.caret, this.caret)) this.digit = null;
  }

  /** Replace the song after an external change (e.g. Claude wrote it). Undo can't cross it. */
  replaceSong(song: Song): void {
    const old = this.song;
    this.song = song;
    this.caret = clampCaret(song, onTrackOf(old, song, this.caret));
    this.anchor = null;
    this.history.clear();
    this.digit = null;
  }

  /**
   * Typing on a rest: give it the pen's length first. A longer rest is split (the rest of it stays
   * rest after the note); a shorter one grows into the rests after it, but never over a note or
   * past the barline. On a note, the pen takes that note's length instead. Returns the song and
   * caret to put the note on.
   */
  private penned(): EditResult {
    const s = this.song;
    const c = this.caret;
    const b = this.beat();
    const unchanged = { song: s, caret: c, firstChangedBar: c.bar };
    if (!b.rest) {
      if (!b.tuplet) this.pen = { d: b.d, dots: b.dots ?? 0 };
      return unchanged;
    }
    const { d, dots } = this.pen;
    if (b.tuplet || (b.d === d && (b.dots ?? 0) === dots)) return unchanged;
    try {
      const r = setDuration(s, c, d, dots);
      return r.dropped && beatUnits(this.pen) > beatUnits(b) ? unchanged : r;
    } catch (e) {
      if (e instanceof EditError) return unchanged;
      throw e;
    }
  }

  /**
   * A note typed at the caret: `then` puts it on the beat. In overwrite mode the beat first takes
   * the pen length if it is a rest (`penned`); in insert mode a beat that already sounds gets a new
   * beat of the pen length before it.
   */
  private entry(then: (r: EditResult) => EditResult, label: string, key?: string): Outcome {
    const c = this.caret;
    const here = `${c.trackId}:${c.bar}:${c.beat}`;
    const beat = this.beat();
    if (this.insertMode && !beat.rest && this.lastEntry !== here) {
      this.history.seal();
      const ins = insertRest(this.song, c, this.pen.d, this.pen.dots);
      const r = EditorSession.chain(ins, then);
      const out = this.commit({ ...r, dropped: ins.dropped } as EditResult, 'Insert note', key, dropped(ins.dropped));
      this.lastEntry = `${this.caret.trackId}:${this.caret.bar}:${this.caret.beat}`;
      return out;
    }
    const out = this.commit(EditorSession.chain(this.penned(), then), label, key);
    this.lastEntry = `${this.caret.trackId}:${this.caret.bar}:${this.caret.beat}`;
    return out;
  }

  /** `then` applied after `first`, as one edit. */
  private static chain(first: EditResult, then: (r: EditResult) => EditResult): EditResult {
    const r = then(first);
    return { ...r, firstChangedBar: Math.min(first.firstChangedBar, r.firstChangedBar) };
  }

  private commit(r: EditResult, label: string, key?: string, message?: string): Outcome {
    const before = this.song;
    const caretBefore = this.caret;
    // An edit that changed nothing (the same fret typed again, Transpose by 0, a value set to what
    // it was) is no undo step, and the app neither re-renders, saves nor sends it.
    if (sameValue(before, r.song)) {
      this.caret = clampCaret(before, r.caret);
      this.history.seal();
      return { changedFrom: null, caretMoved: true, message };
    }
    this.song = r.song;
    this.caret = clampCaret(r.song, r.caret);
    this.history.record({ before, after: r.song, caretBefore, caretAfter: this.caret, label, key });
    const out: Outcome = { changedFrom: r.firstChangedBar, caretMoved: true, message };
    // Notes "removed to make room": show where they were. Only for edits that keep bars in place.
    if ((r as { dropped?: number }).dropped && FLASH_REMOVED.has(label))
      out.removed = removedNotes(before, r.song, caretBefore.trackId, r.firstChangedBar);
    return out;
  }

  /** Track ops don't move the caret by themselves; `caret` is where it goes (another track after an add). */
  private commitTrack(r: TrackResult, label: string, caret: Caret, message?: string): Outcome {
    return this.commit({ song: r.song, caret: clampCaret(r.song, caret), firstChangedBar: 0 }, label, undefined, message);
  }

  private beat() {
    return locate(this.song, this.caret).beat;
  }

  /** Run a command somewhere else than at the caret, which stays where it is, as does the selection. Undo goes to where it was done. */
  runAt(cmd: EditCommand, at: Caret): Outcome {
    const { caret, anchor } = this;
    this.caret = clampCaret(this.song, at);
    this.anchor = null;
    const out = this.run(cmd);
    this.caret = clampCaret(this.song, caret);
    this.anchor = anchor && clampCaret(this.song, anchor);
    return out;
  }

  /** Run one command. `now` is a ms timestamp, for the two-digit fret window. */
  run(cmd: EditCommand, now = performance.now()): Outcome {
    if (cmd.kind !== 'digit') this.digit = null;
    // A chord: notes typed on one beat, moving between strings, don't insert a beat each.
    const sameBeat =
      cmd.kind === 'digit' ||
      cmd.kind === 'dead' ||
      cmd.kind === 'drumAt' ||
      (cmd.kind === 'move' && (cmd.move === 'stringUp' || cmd.move === 'stringDown'));
    if (!sameBeat) this.lastEntry = null;
    try {
      return this.exec(cmd, now);
    } catch (e) {
      if (e instanceof EditError) return { ...NONE, message: e.message };
      throw e;
    }
  }

  private exec(cmd: EditCommand, now: number): Outcome {
    const sel = this.selection();
    if (sel && USES_SELECTION.has(cmd.kind)) return this.onSelection(cmd, sel);
    if (sel && !KEEPS_SELECTION.has(cmd.kind)) this.anchor = null;
    const c = this.caret;
    const s = this.song;
    const special = this.kind === 'drums' ? this.drumCommand(cmd) : this.kind === 'keys' ? this.keysCommand(cmd) : null;
    if (special) return special;
    switch (cmd.kind) {
      case 'extend': {
        const next = moveCaret(s, c, cmd.move);
        this.history.seal();
        if (!next) return NONE;
        this.anchor ??= c;
        this.caret = next;
        return { ...NONE, caretMoved: true };
      }
      case 'selectAll': {
        const r = selectAround(s, c, sel);
        this.history.seal();
        this.anchor = { ...c, bar: r.from.bar, beat: r.from.beat };
        this.caret = { ...c, bar: r.to.bar, beat: r.to.beat };
        return { ...NONE, caretMoved: true };
      }
      case 'copy':
        return { ...NONE, message: 'Select beats first (Shift+arrows or Ctrl+A).' };
      case 'cut':
        return { ...NONE, message: 'Select beats first (Shift+arrows or Ctrl+A).' };
      case 'paste': {
        if (!clipboard) return { ...NONE, message: 'Nothing copied yet.' };
        const r = pasteClip(s, c, clipboard);
        return this.commit(r, 'Paste', undefined, dropped(r.dropped));
      }
      case 'transpose':
        return this.commit(transpose(s, c, sel, cmd.semitones), 'Transpose', 'transpose');
      case 'moveString':
        return this.commit(moveToString(s, c, sel, cmd.dir), 'Move to string');
      case 'askClaude':
        return { ...NONE, ask: true };
      case 'harmonize':
        return this.commit({ song: cmd.song, caret: c, firstChangedBar: cmd.firstChangedBar }, 'Harmonize', undefined, cmd.message);
      case 'loopSelection': {
        const r = sel ?? selectAround(s, c, null);
        return { ...NONE, loop: [r.from.bar, r.to.bar] };
      }
      case 'duplicateSelection': {
        const r = duplicateRange(s, selectAround(s, c, null));
        return this.commit(r, 'Duplicate', undefined, dropped(r.dropped));
      }
      case 'move': {
        const next = moveCaret(s, c, cmd.move);
        this.history.seal();
        // → on the song's last beat adds a bar, as in Guitar Pro and Soundslice.
        if (!next && cmd.move === 'nextBeat') return this.commit(insertBar(s, c, 'after'), 'Add bar');
        if (!next) return NONE;
        this.caret = next;
        return { ...NONE, caretMoved: true };
      }
      case 'digit': {
        const prev = this.digit;
        const joined = prev && sameCaret(prev.caret, c) && now - prev.at <= TWO_DIGIT_MS ? prev.value * 10 + cmd.digit : null;
        const max = s.tracks.find((t) => t.id === c.trackId)?.frets ?? 24;
        const fret = joined !== null && joined <= max ? joined : cmd.digit;
        this.digit = joined !== null && joined <= max ? null : { value: cmd.digit, at: now, caret: c };
        const key = `fret:${c.bar}:${c.beat}:${c.string}`;
        if (joined === null || joined > max) this.history.seal();
        return this.entry((p) => setFret(p.song, p.caret, fret), `Fret ${fret}`, key);
      }
      case 'dead':
        return this.entry((p) => setFret(p.song, p.caret, 'x'), 'Dead note');
      case 'insertMode':
        this.insertMode = !this.insertMode;
        return {
          ...NONE,
          message: this.insertMode
            ? 'Insert mode: notes typed on a note go on a new beat before it (Shift+Insert to turn off).'
            : 'Typing replaces notes again.',
        };
      case 'fretAt': {
        if (this.kind === 'drums' || this.kind === 'keys') throw new EditError('The fretboard edits guitar and bass tracks.');
        this.history.seal();
        const at = clampCaret(s, { ...c, string: cmd.string });
        this.caret = at;
        if (locate(s, at).beat.notes?.find((n) => n.s === at.string)?.f === cmd.fret) return this.commit(deleteNote(s, at), 'Delete note');
        return this.commit(
          EditorSession.chain(this.penned(), (p) => setFret(p.song, p.caret, cmd.fret)),
          `Fret ${cmd.fret}`,
        );
      }
      case 'drumAt':
        throw new EditError('Only a drum track has a kit.');
      case 'deleteNote':
        return this.commit(deleteNote(s, c), 'Delete note');
      case 'rest':
        return this.commit(makeRest(s, c), 'Rest');
      case 'deleteBeat': {
        const r = deleteBeat(s, c);
        return this.commit(r, 'Delete beat', undefined, dropped(r.dropped));
      }
      case 'insertRest': {
        const b = this.beat();
        const r = insertRest(s, c, b.d, b.tuplet ? 0 : (b.dots ?? 0));
        return this.commit(r, 'Insert rest', undefined, dropped(r.dropped));
      }
      case 'longer':
      case 'shorter':
      case 'duration':
      case 'dot': {
        const b = this.beat();
        let d = b.d;
        let dots = b.dots ?? 0;
        if (cmd.kind === 'longer') d = Math.max(1, d / 2);
        else if (cmd.kind === 'shorter') d = Math.min(64, d * 2);
        else if (cmd.kind === 'duration') d = cmd.d;
        else dots = (dots + 1) % 3;
        this.pen = { d, dots };
        if (d === b.d && dots === (b.dots ?? 0)) return NONE;
        const r = setDuration(s, c, d, dots);
        return this.commit(r, 'Duration', undefined, dropped(r.dropped));
      }
      case 'triplet': {
        const r = setTuplet(s, c, this.beat().tuplet ? null : [3, 2]);
        return this.commit(r, 'Triplet', undefined, dropped(r.dropped));
      }
      case 'tie':
        return this.commit(toggleTie(s, c), 'Tie');
      case 'tech':
        return this.commit(toggleTechniqueRange(s, c, sel, cmd.token), 'Technique');
      case 'bend':
        return this.commit(cycleBend(s, c), 'Bend');
      case 'bendPicker': {
        const note = this.beat().notes?.find((n) => n.s === c.string);
        if (!note) throw new EditError(`No note on string ${c.string} to bend.`);
        if (note.f === 'x') throw new EditError("A dead note can't be bent.");
        return { ...NONE, bendPicker: true };
      }
      case 'setBend':
        return this.commit(setBend(s, c, cmd.bend), 'Bend');
      case 'beatProps':
        return this.commit(setBeatProps(s, c, cmd.props), 'Beat');
      case 'inspector':
        return { ...NONE, inspector: true };
      case 'insertBar':
        return this.commit(insertBar(s, c, cmd.where), 'Insert bar');
      case 'duplicateBar':
        return this.commit(duplicateBar(s, c), 'Duplicate bar');
      case 'deleteBar': {
        const r = deleteBar(s, c);
        const n = r.dropped;
        return takesBack(this.commit(r, 'Delete bar', undefined, n ? `Deleted a bar with ${n} note${n === 1 ? '' : 's'}.` : undefined));
      }
      case 'barTempo':
        return this.commit(setBarTempo(s, c, cmd.bpm), 'Tempo');
      case 'barMarker':
        return this.commit(setBarMarker(s, c, cmd.text), 'Marker');
      case 'addSection':
        return this.commit(addSection(s, c, 'Section', 4), 'Add section');
      case 'renameSection':
        return this.commit(renameSection(s, c, cmd.name), 'Rename section');
      case 'sectionRepeat':
        return this.commit(setSectionRepeat(s, c, cmd.times), 'Section repeat');
      case 'duplicateSection':
        return this.commit(duplicateSection(s, c, cmd.mode), cmd.mode === 'unique' ? 'Make section unique' : 'Duplicate section');
      case 'playSectionAgain':
        return this.commit(playSectionAgain(s, c), 'Play section again');
      case 'moveSection': {
        const r = moveSection(s, c, cmd.dir);
        return this.commit(r, 'Move section', undefined, dropped(r.dropped));
      }
      case 'removeSection': {
        const r = removeSection(s, c);
        const n = r.dropped;
        const name = partNameAt(s, c.bar);
        const with_ = n ? ` with ${n} note${n === 1 ? '' : 's'}` : '';
        return takesBack(this.commit(r, 'Remove section', undefined, `Removed ${name}${with_}.`));
      }
      case 'addTrack': {
        const r = addTrack(s, cmd.trackKind);
        // Start typing on the new track.
        const string = startRow(cmd.trackKind);
        return this.commitTrack(r, 'Add track', { ...c, trackId: r.trackId, bar: c.bar, beat: 0, string });
      }
      case 'removeTrack': {
        if (cmd.trackId === c.trackId) throw new EditError('Switch to another track before removing this one.');
        const r = removeTrack(s, cmd.trackId);
        const n = r.dropped;
        return this.commitTrack(
          r,
          'Remove track',
          c,
          n ? `Removed a track with ${n} note${n === 1 ? '' : 's'}. Ctrl+Z brings it back.` : undefined,
        );
      }
      case 'trackProps':
        return this.commitTrack(setTrackProps(s, cmd.trackId, cmd.props), 'Track', c);
      case 'retune': {
        const r = retuneTrack(s, cmd.trackId, cmd.tuning, cmd.keep, cmd.name);
        const n = r.dropped;
        return this.commitTrack(
          r,
          'Tuning',
          c,
          n
            ? `Removed ${n} note${n === 1 ? '' : 's'} that the new tuning can’t play. Ctrl+Z brings ${n === 1 ? 'it' : 'them'} back.`
            : undefined,
        );
      }
      case 'editTrack': {
        const t = s.tracks.find((x) => x.id === cmd.trackId);
        if (!t) throw new EditError(`No track "${cmd.trackId}".`);
        if (cmd.trackId === c.trackId) return NONE;
        this.history.seal();
        this.trackCarets.set(c.trackId, c);
        this.anchor = null;
        const back = this.trackCarets.get(cmd.trackId);
        // Back to where the caret was on that track; else the same bar, keeping the row only between
        // fretted tracks (rows mean different things per kind: strings, drum lanes, keys).
        const fretted = (k?: string) => k === 'guitar' || k === 'bass';
        const string = fretted(t.kind) && fretted(this.kind) ? c.string : startRow(t.kind);
        this.caret = clampCaret(s, back ?? { ...c, trackId: cmd.trackId, string });
        return { ...NONE, caretMoved: true };
      }
      case 'timeSignature': {
        const r = setTimeSignature(s, c, cmd.ts);
        return this.commit(r, 'Time signature', undefined, dropped(r.dropped));
      }
      case 'songInfo':
        return this.commit(setSongInfo(s, c, cmd.info), 'Song info');
      case 'songTempo':
        return this.commit(setSongTempo(s, c, cmd.bpm), 'Song tempo');
      case 'songTimeSignature': {
        const r = setSongTimeSignature(s, c, cmd.ts);
        return this.commit(r, 'Song time signature', undefined, dropped(r.dropped));
      }
      case 'undo':
      case 'redo': {
        const h = cmd.kind === 'undo' ? this.history.undo() : this.history.redo();
        if (!h) return NONE;
        this.song = h.song;
        this.caret = clampCaret(h.song, h.caret);
        // Snapshots don't know which bar changed; re-render the whole score.
        return { changedFrom: 0, caretMoved: true };
      }
      case 'exit':
        return { ...NONE, exit: true };
    }
  }

  /**
   * Commands that mean something else on a drum track: a digit or X toggles a hit on the caret's
   * lane, Delete removes it, A toggles the accent. Fret-only commands explain themselves.
   * Returns null for commands that work the same on every track.
   */
  private drumCommand(cmd: EditCommand): Outcome | null {
    const c = this.caret;
    const s = this.song;
    switch (cmd.kind) {
      case 'digit':
      case 'dead':
        this.history.seal();
        return this.entry((p) => toggleDrum(p.song, p.caret), 'Drum hit');
      case 'drumAt':
        this.history.seal();
        this.caret = { ...c, string: DRUM_LANES.indexOf(cmd.piece) + 1 };
        return this.entry((p) => toggleDrum(p.song, p.caret), 'Drum hit');
      case 'deleteNote':
        return this.commit(removeDrum(s, c), 'Remove hit');
      case 'tech':
        if (cmd.token === 'ac') return this.commit(toggleDrumFlag(s, c, 'accent'), 'Accent');
        throw new EditError('Drum hits take an accent (A) but no other techniques.');
      case 'bend':
      case 'bendPicker':
      case 'setBend':
        throw new EditError('Drum hits can’t be bent.');
      case 'tie':
        throw new EditError('Drum hits can’t be tied.');
      case 'transpose':
      case 'moveString':
        throw new EditError('Drum hits have no pitch to transpose.');
      default:
        return null;
    }
  }

  /**
   * Commands that mean something else on a keys track: a digit or X toggles the caret row's note,
   * Delete removes it; Ctrl+↑/↓ transposes as on guitar. Returns null for the shared commands.
   */
  private keysCommand(cmd: EditCommand): Outcome | null {
    const c = this.caret;
    const s = this.song;
    switch (cmd.kind) {
      case 'digit':
      case 'dead':
        this.history.seal();
        return this.entry((p) => togglePitch(p.song, p.caret), 'Note');
      case 'deleteNote':
        return this.commit(removePitch(s, c), 'Remove note');
      case 'tech':
      case 'bend':
      case 'bendPicker':
      case 'setBend':
        throw new EditError('Keys notes have no techniques or bends.');
      case 'tie':
        throw new EditError('Keys notes can’t be tied yet.');
      case 'moveString':
        throw new EditError('Keys have no strings; use Ctrl+↑/↓ to transpose.');
      default:
        return null;
    }
  }

  private onSelection(cmd: EditCommand, sel: Range): Outcome {
    const s = this.song;
    const n = rangeBeats(s, sel);
    switch (cmd.kind) {
      case 'copy':
        clipboard = copyRange(s, sel);
        return { ...NONE, message: `Copied ${beats(n)}.` };
      case 'cut': {
        const r = clearRange(s, sel);
        clipboard = copyRange(s, sel);
        this.anchor = null;
        return this.commit(r, 'Cut', undefined, `Cut ${beats(n)}.`);
      }
      case 'deleteNote':
      case 'deleteBeat': {
        const r = clearRange(s, sel);
        this.anchor = null;
        return this.commit(r, 'Clear');
      }
      case 'paste': {
        if (!clipboard) return { ...NONE, message: 'Nothing copied yet.' };
        const r = pasteClip(s, { ...this.caret, bar: sel.from.bar, beat: sel.from.beat }, clipboard);
        this.anchor = null;
        return this.commit(r, 'Paste', undefined, dropped(r.dropped));
      }
      case 'duplicateSelection': {
        const r = duplicateRange(s, sel);
        this.anchor = null;
        return this.commit(r, 'Duplicate', undefined, dropped(r.dropped));
      }
      case 'exit':
        // Esc drops the selection before it leaves edit mode.
        this.anchor = null;
        return { ...NONE, caretMoved: true };
      default:
        return NONE;
    }
  }
}

/** True while no track plays anything yet: a new song. Patterns count, wherever they're used. */
export function songIsEmpty(song: Song): boolean {
  const sounds = (v: unknown): boolean => {
    if (Array.isArray(v)) return v.some(sounds);
    if (!v || typeof v !== 'object') return false;
    const o = v as Record<string, unknown>;
    for (const k of ['notes', 'drums', 'pitches']) if (Array.isArray(o[k]) && (o[k] as unknown[]).length) return true;
    return Object.values(o).some(sounds);
  };
  return !sounds(song.sections) && !sounds((song as { patterns?: unknown }).patterns);
}

/** Where the caret starts on a track of this kind: snare on drums, middle C on keys, the top string otherwise. */
const startRow = (kind?: Track['kind']) => (kind === 'drums' ? DEFAULT_DRUM_LANE : kind === 'keys' ? DEFAULT_KEYS_ROW : 1);

/** Edits whose dropped notes are flashed: they keep every bar where it was. */
const FLASH_REMOVED = new Set([
  'Paste',
  'Duplicate',
  'Delete beat',
  'Insert rest',
  'Insert note',
  'Duration',
  'Triplet',
  'Time signature',
  'Song time signature',
]);

const dropped = (n: number) =>
  n ? `Removed ${n} note${n === 1 ? '' : 's'} to make room. Ctrl+Z brings ${n === 1 ? 'it' : 'them'} back.` : undefined;

/** `caret` on `song`; if its track is gone, the caret moves to the track now in its place (or the last one). */
export function onTrackOf(old: Song, song: Song, caret: Caret): Caret {
  if (song.tracks.some((t) => t.id === caret.trackId) || !song.tracks.length) return caret;
  const was = old.tracks.findIndex((t) => t.id === caret.trackId);
  const t = song.tracks[Math.min(Math.max(0, was), song.tracks.length - 1)]!;
  return { trackId: t.id, bar: caret.bar, beat: 0, string: startRow(t.kind) };
}
