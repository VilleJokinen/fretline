/**
 * Edit-mode session for one song: the working copy, the caret, undo history and the keyboard
 * commands that drive song-core's edit ops. Plain TypeScript (no runes) so it is unit-testable;
 * the App mirrors `song` and `caret` into reactive state after each command.
 */
import {
  clampCaret,
  cycleBend,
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
  removeTrack,
  setTrackProps,
  retuneTrack,
  type TrackResult,
  setTuplet,
  toggleTechnique,
  toggleTie,
  type Caret,
  type EditResult,
  type Song,
} from '@fretline/song-core';
import { TWO_DIGIT_MS, type EditCommand } from './keys.ts';

export interface Outcome {
  /** The song changed: re-render from this written bar. */
  changedFrom: number | null;
  /** The caret moved (or the song changed). */
  caretMoved: boolean;
  /** Something to tell the user: an edit that couldn't be done, or notes that were removed. */
  message?: string;
  /** Exit edit mode. */
  exit?: boolean;
  /** Show or hide the beat inspector. */
  inspector?: boolean;
}

const NONE: Outcome = { changedFrom: null, caretMoved: false };

const sameCaret = (a: Caret, b: Caret) => a.trackId === b.trackId && a.bar === b.bar && a.beat === b.beat && a.string === b.string;

export class EditorSession {
  song: Song;
  caret: Caret;
  readonly history = new EditHistory();
  private digit: { value: number; at: number; caret: Caret } | null = null;

  constructor(song: Song, trackId: string, caret?: Partial<Caret>) {
    this.song = song;
    this.caret = clampCaret(song, { trackId, bar: 0, beat: 0, string: 1, ...caret });
  }

  /** Put the caret somewhere (a click). */
  place(caret: Caret): boolean {
    const c = clampCaret(this.song, caret);
    this.digit = null;
    this.history.seal();
    if (sameCaret(c, this.caret)) return false;
    this.caret = c;
    return true;
  }

  /** Replace the song after an external change (e.g. Claude wrote it). Undo can't cross it. */
  replaceSong(song: Song): void {
    this.song = song;
    this.caret = clampCaret(song, this.caret);
    this.history.clear();
    this.digit = null;
  }

  private commit(r: EditResult, label: string, key?: string, message?: string): Outcome {
    const before = this.song;
    const caretBefore = this.caret;
    this.song = r.song;
    this.caret = clampCaret(r.song, r.caret);
    this.history.record({ before, after: r.song, caretBefore, caretAfter: this.caret, label, key });
    return { changedFrom: r.firstChangedBar, caretMoved: true, message };
  }

  /** Track ops don't move the caret by themselves; `caret` is where it goes (another track after an add). */
  private commitTrack(r: TrackResult, label: string, caret: Caret, message?: string): Outcome {
    return this.commit({ song: r.song, caret: clampCaret(r.song, caret), firstChangedBar: 0 }, label, undefined, message);
  }

  private beat() {
    return locate(this.song, this.caret).beat;
  }

  /** Run one command. `now` is a ms timestamp, for the two-digit fret window. */
  run(cmd: EditCommand, now = performance.now()): Outcome {
    if (cmd.kind !== 'digit') this.digit = null;
    try {
      return this.exec(cmd, now);
    } catch (e) {
      if (e instanceof EditError) return { ...NONE, message: e.message };
      throw e;
    }
  }

  private exec(cmd: EditCommand, now: number): Outcome {
    const c = this.caret;
    const s = this.song;
    switch (cmd.kind) {
      case 'move': {
        const next = moveCaret(s, c, cmd.move);
        this.history.seal();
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
        return this.commit(setFret(s, c, fret), `Fret ${fret}`, key);
      }
      case 'dead':
        return this.commit(setFret(s, c, 'x'), 'Dead note');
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
        return this.commit(toggleTechnique(s, c, cmd.token), 'Technique');
      case 'bend':
        return this.commit(cycleBend(s, c), 'Bend');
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
        return this.commit(
          r,
          'Delete bar',
          undefined,
          n ? `Deleted a bar with ${n} note${n === 1 ? '' : 's'}. Ctrl+Z brings it back.` : undefined,
        );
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
        return this.commit(
          r,
          'Remove section',
          undefined,
          n ? `Removed a section with ${n} note${n === 1 ? '' : 's'}. Ctrl+Z brings it back.` : undefined,
        );
      }
      case 'addTrack': {
        const r = addTrack(s, cmd.trackKind);
        // Start typing on the new track.
        return this.commitTrack(r, 'Add track', { ...c, trackId: r.trackId, bar: c.bar, beat: 0, string: 1 });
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
        if (!t || (t.kind !== 'guitar' && t.kind !== 'bass')) throw new EditError('Only guitar and bass tracks can be edited for now.');
        if (cmd.trackId === c.trackId) return NONE;
        this.history.seal();
        this.caret = clampCaret(s, { ...c, trackId: cmd.trackId });
        return { ...NONE, caretMoved: true };
      }
      case 'timeSignature': {
        const r = setTimeSignature(s, c, cmd.ts);
        return this.commit(r, 'Time signature', undefined, dropped(r.dropped));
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
}

const dropped = (n: number) =>
  n ? `Removed ${n} note${n === 1 ? '' : 's'} to make room. Ctrl+Z brings ${n === 1 ? 'it' : 'them'} back.` : undefined;
