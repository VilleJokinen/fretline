/**
 * Palm-muted and dead notes on guitar tracks play as a short cut of the open-string sample, which
 * sounds like a staccato note, not a chug. GM program 28 (Electric Guitar, muted) has a real muted
 * sample, so for those notes the track's channel switches to program 28 for the length of the hit
 * and back for the next normal note. A program change doesn't cut notes already ringing, so
 * overlapping tails keep their voice.
 */
import * as alphaTab from '@coderline/alphatab';

export const GM_MUTED_GUITAR = 28;
const FIRST_GUITAR = 24;
const LAST_GUITAR = 28;

export interface MuteRemapOptions {
  /** Ticks the MIDI is shifted from the notation (AlphaSynthMidiFileHandler.tickShift), or null to work it out. */
  tickShift: number | null;
  /** The program the track's channel plays right now (the amp-sim stand-in counts, not the score's own). */
  programOf: (track: alphaTab.model.Track) => number;
}

/** Rewrites `midi` in place. Returns how many program switches were added. */
export function remapMutedNotes(midi: alphaTab.midi.MidiFile, score: alphaTab.model.Score, opts: MuteRemapOptions): number {
  type Info = { channels: Set<number>; program: number; muted: Set<string> };
  const infos: Info[] = [];
  let firstNoteStart: number | null = null;
  for (const track of score.tracks) {
    if (track.isPercussion) continue;
    const program = opts.programOf(track);
    if (program < FIRST_GUITAR || program > LAST_GUITAR) continue;
    const info: Info = {
      channels: new Set([track.playbackInfo.primaryChannel, track.playbackInfo.secondaryChannel]),
      program,
      muted: new Set(),
    };
    for (const staff of track.staves)
      for (const bar of staff.bars)
        for (const voice of bar.voices)
          for (const beat of voice.beats)
            for (const note of beat.notes) {
              const start = beat.absolutePlaybackStart;
              if (firstNoteStart === null || start < firstNoteStart) firstNoteStart = start;
              if (note.isPalmMute || note.isDead) info.muted.add(`${start}:${note.realValue}`);
            }
    if (info.muted.size > 0) infos.push(info);
  }
  if (infos.length === 0) return 0;

  const events = midi.tracks.flatMap((t) => t.events);
  const noteOn = (e: alphaTab.midi.MidiEvent): e is alphaTab.midi.NoteOnEvent => e instanceof alphaTab.midi.NoteOnEvent;
  let shift = opts.tickShift;
  if (shift === null) {
    let first: number | null = null;
    for (const e of events) if (noteOn(e) && (first === null || e.tick < first)) first = e.tick;
    shift = first === null || firstNoteStart === null ? 0 : first - firstNoteStart;
  }

  let added = 0;
  for (const info of infos) {
    // Per tick: are all the hits on this track's channels muted?
    const byTick = new Map<number, boolean>();
    for (const e of events) {
      if (!noteOn(e) || !info.channels.has(e.channel)) continue;
      const muted = info.muted.has(`${e.tick - shift}:${e.noteKey}`);
      byTick.set(e.tick, (byTick.get(e.tick) ?? true) && muted);
    }
    let current = info.program;
    const insertions = new Map<number, alphaTab.midi.ProgramChangeEvent[]>();
    for (const tick of [...byTick.keys()].sort((a, b) => a - b)) {
      const want = byTick.get(tick) ? GM_MUTED_GUITAR : info.program;
      if (want === current) continue;
      current = want;
      // Notes of the primary and secondary channel both need the switch.
      insertions.set(
        tick,
        [...info.channels].map((c) => new alphaTab.midi.ProgramChangeEvent(0, tick, c, want)),
      );
      added++;
    }
    for (const t of midi.tracks) {
      const out: alphaTab.midi.MidiEvent[] = [];
      // Just before the first note-on of the tick, so the track's own program change at tick 0 (written
      // earlier in the tick) doesn't override ours.
      const done = new Set<number>();
      for (const e of t.events) {
        const add = noteOn(e) && !done.has(e.tick) ? insertions.get(e.tick) : undefined;
        if (add) {
          done.add(e.tick);
          for (const p of add) {
            p.track = e.track;
            out.push(p);
          }
        }
        out.push(e);
      }
      t.events.length = 0;
      t.events.push(...out);
    }
  }
  return added;
}
