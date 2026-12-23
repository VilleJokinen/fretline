// alphaTab Score → standard files: Guitar Pro 7 (`.gp`) and Standard MIDI (`.mid`).
//
// Separate entry point (`@fretline/song-core/export-score`) like import-score.ts, so the core
// stays free of alphaTab. alphaTab writes both formats; this module works around what its writers
// drop silently, and says what the format itself can't hold (docs/03#exported-formats).
//
// Both functions change the score they are given: pass one parsed for the export, not one on screen.

import * as alphaTab from '@coderline/alphatab';

export interface ExportResult {
  bytes: Uint8Array;
  /** What the file could not hold exactly, one line each. */
  warnings: string[];
}

type Point = alphaTab.model.BendPoint;

const quiet = () => {
  const s = new alphaTab.Settings();
  s.core.logLevel = alphaTab.LogLevel.None;
  return s;
};

// ── Guitar Pro ──────────────────────────────────────────────────────────────

/**
 * A curve as Guitar Pro stores it: a start, one middle value held between two offsets, and an end.
 * alphaTab writes at most four points and leaves out longer curves altogether, including the
 * five-point padding of to-alphatex.ts. `exact` is false when the shape had to change.
 */
export function gpCurve(points: { offset: number; value: number }[]): { points: { offset: number; value: number }[]; exact: boolean } {
  const pts = points.filter((p, i) => i === 0 || p.offset !== points[i - 1]!.offset || p.value !== points[i - 1]!.value);
  if (pts.length <= 3 || (pts.length === 4 && pts[1]!.value === pts[2]!.value)) return { points: pts, exact: true };
  const a = pts[0]!;
  const b = pts.at(-1)!;
  const line = (o: number) => (b.offset === a.offset ? a.value : a.value + ((b.value - a.value) * (o - a.offset)) / (b.offset - a.offset));
  // The middle value is the point furthest from the straight line, held for as long as the curve stays on it.
  let k = 1;
  for (let i = 2; i < pts.length - 1; i++) {
    if (Math.abs(pts[i]!.value - line(pts[i]!.offset)) > Math.abs(pts[k]!.value - line(pts[k]!.offset))) k = i;
  }
  let end = k;
  while (end + 1 < pts.length - 1 && pts[end + 1]!.value === pts[k]!.value) end++;
  return { points: [a, pts[k]!, pts[end]!, b], exact: false };
}

/**
 * alphaTab writes text in CDATA sections without escaping the marker that ends one, so a title with
 * `]]>` would make the file unreadable. Splitting it over two sections keeps the text as it is.
 */
const cdata = (s: string) => s.replaceAll(']]>', ']]]]><![CDATA[>');

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function exportGuitarPro(score: alphaTab.model.Score): ExportResult {
  const settings = quiet();
  let simplified = 0;
  const fit = (points: Point[]): Point[] => {
    const c = gpCurve(points);
    if (!c.exact) simplified++;
    return c.points.map((p) => new alphaTab.model.BendPoint(p.offset, p.value));
  };
  for (const k of ['title', 'subTitle', 'artist', 'album', 'words', 'music', 'copyright', 'tab', 'instructions', 'notices'] as const)
    score[k] = cdata(score[k]);
  for (const m of score.masterBars)
    if (m.section) {
      m.section.marker = cdata(m.section.marker);
      m.section.text = cdata(m.section.text);
    }
  for (const track of score.tracks) {
    track.name = cdata(track.name);
    track.shortName = cdata(track.shortName);
    for (const staff of track.staves)
      for (const bar of staff.bars) {
        // Likewise a key signature past seven sharps or flats, which there is no such thing as.
        if (!(bar.keySignature >= -7 && bar.keySignature <= 7)) bar.keySignature = 0;
        for (const voice of bar.voices)
          for (const beat of voice.beats) {
            // A damaged file can leave a tuplet half set, which the writer can't put into words.
            if (!(beat.tupletNumerator > 0 && beat.tupletDenominator > 0)) beat.tupletNumerator = beat.tupletDenominator = -1;
            if (beat.text) beat.text = cdata(beat.text);
            if (beat.whammyBarPoints?.length) beat.whammyBarPoints = fit(beat.whammyBarPoints);
            for (const n of beat.notes) if (n.bendPoints?.length) n.bendPoints = fit(n.bendPoints);
          }
      }
  }
  const bytes = new alphaTab.exporter.Gp7Exporter().export(score, settings);
  return {
    bytes,
    warnings: simplified
      ? [`${count(simplified, 'detailed bend or whammy curve was', 'detailed bend or whammy curves were')} simplified`]
      : [],
  };
}

// ── MIDI ────────────────────────────────────────────────────────────────────

const DRUM_CHANNEL = 9;
/** Channels a pitched track can use. */
const PITCHED = Array.from({ length: 16 }, (_, i) => i).filter((c) => c !== DRUM_CHANNEL);
/** Score channels that stand for "track n" until they are mapped to real ones; clear of the drum channel. */
const BASE = 16;

/** MIDI meta event 03: the name of a track chunk (of the song, in the first one). */
function nameEvent(track: number, name: string): alphaTab.midi.MidiEvent {
  const text = new TextEncoder().encode(name).slice(0, 127);
  const bytes = new Uint8Array([0xff, 0x03, text.length, ...text]);
  return {
    track,
    tick: 0,
    writeTo: (s: { write(b: Uint8Array, at: number, n: number): void }) => s.write(bytes, 0, bytes.length),
  } as unknown as alphaTab.midi.MidiEvent;
}

/** Puts tempo and time signatures in a chunk of their own and each score track in the next ones. */
class TrackChunks extends alphaTab.midi.AlphaSynthMidiFileHandler {
  private ended = false;
  constructor(
    file: alphaTab.midi.MidiFile,
    private readonly channels: Map<number, number>,
  ) {
    super(file, true);
  }
  private ch(c: number) {
    return this.channels.get(c) ?? c;
  }
  override addNote(track: number, start: number, length: number, key: number, velocity: number, channel: number) {
    super.addNote(track + 1, start, length, key, velocity, this.ch(channel));
  }
  override addControlChange(track: number, tick: number, channel: number, controller: alphaTab.midi.ControllerType, value: number) {
    super.addControlChange(track + 1, tick, this.ch(channel), controller, value);
  }
  override addProgramChange(track: number, tick: number, channel: number, program: number) {
    super.addProgramChange(track + 1, tick, this.ch(channel), program);
  }
  // addNoteBend goes through here too (standard MIDI has no bend per note).
  override addBend(track: number, tick: number, channel: number, value: number) {
    super.addBend(track + 1, tick, this.ch(channel), value);
  }
  override finishTrack(track: number, tick: number) {
    if (!this.ended) super.finishTrack(0, tick);
    this.ended = true;
    super.finishTrack(track + 1, tick);
  }
}

/**
 * The song as it plays (repeats written out) as a type 1 MIDI file: one chunk with the title,
 * tempos and time signatures, then one named chunk per track.
 */
export function exportMidi(score: alphaTab.model.Score): ExportResult {
  const isDrums = (t: alphaTab.model.Track) => t.staves.some((s) => s.isPercussion);
  const pitched = score.tracks.filter((t) => !isDrums(t));
  // Two channels per track keep a bend off the track's other notes; with many tracks, one each.
  const per = pitched.length * 2 <= PITCHED.length ? 2 : 1;
  const channels = new Map<number, number>();
  for (const t of score.tracks) if (isDrums(t)) t.playbackInfo.primaryChannel = t.playbackInfo.secondaryChannel = DRUM_CHANNEL;
  pitched.forEach((t, i) => {
    t.playbackInfo.primaryChannel = BASE + 2 * i;
    t.playbackInfo.secondaryChannel = BASE + 2 * i + 1;
    channels.set(BASE + 2 * i, PITCHED[(per * i) % PITCHED.length]!);
    channels.set(BASE + 2 * i + 1, PITCHED[(per * i + per - 1) % PITCHED.length]!);
  });

  const file = new alphaTab.midi.MidiFile();
  file.format = alphaTab.midi.MidiFileFormat.MultiTrack;
  file.addEvent(nameEvent(0, score.title));
  for (const t of score.tracks) file.addEvent(nameEvent(t.index + 1, t.name));
  new alphaTab.midi.MidiFileGenerator(score, quiet(), new TrackChunks(file, channels)).generate();
  const warnings =
    pitched.length > PITCHED.length ? ['MIDI has 15 channels for pitched tracks, so some tracks share a channel and its sound'] : [];
  return { bytes: file.toBinary(), warnings };
}
