/**
 * The Harmonize dialog's logic (docs/21, H3): turn the dialog's choices into one new song, and
 * the prompt "Refine with Claude" copies. Pure, so it is tested without the dialog.
 */
import {
  chordLabelsAt,
  harmonizeLine,
  saveHarmonyAnnotations,
  voiceName,
  writtenBars,
  type HarmonizeResult,
  type HarmonyTarget,
  type HarmonyVoice,
  type Range,
  type Song,
} from '@fretline/song-core';
import { PRODUCT_NAME } from '../product.ts';

export interface HarmonizeRequest {
  /** The melody track. */
  source: string;
  /** The editor selection, or null for the whole song. */
  range: Range | null;
  voice: HarmonyVoice;
  target: HarmonyTarget;
  /** Keys the user changed, per section id. */
  keys: Record<string, string>;
  /** Chords the user changed: bar (written order), offset in the bar (units) and the new symbol ("" = none). */
  chords: { bar: number; offset: number; symbol: string }[];
  chordAware: boolean;
  keepPedalTones: boolean;
  /** Write the changed keys and chords into the song (else they steer this harmony only). */
  save: boolean;
}

export interface HarmonizeOutcome {
  song: Song;
  firstChangedBar: number;
  /** The track the harmony went to. */
  track: string;
  trackName: string;
  /** Written bars (0-based) the harmony covers. */
  fromBar: number;
  toBar: number;
  message: string;
  result: HarmonizeResult;
}

/** Written bars (0-based, inclusive) a request covers. */
export function barsOf(song: Song, range: Range | null): { fromBar: number; toBar: number } {
  return range ? { fromBar: range.from.bar, toBar: range.to.bar } : { fromBar: 0, toBar: Math.max(0, writtenBars(song).length - 1) };
}

export function harmonize(song: Song, req: HarmonizeRequest): HarmonizeOutcome {
  const range = req.range ?? barsOf(song, null);
  // Corrected chords steer the harmony as labels on the melody; without "save" they come off again.
  const labelled = req.chords.length ? saveHarmonyAnnotations(song, { track: req.source, chords: req.chords }) : song;
  const result = harmonizeLine(labelled, {
    source: req.source,
    range,
    voices: [req.voice],
    target: req.target,
    key: Object.keys(req.keys).length ? req.keys : undefined,
    chordAware: req.chordAware,
    keepPedalTones: req.keepPedalTones,
  });
  let out = result.song;
  if (req.save) {
    if (Object.keys(req.keys).length) out = saveHarmonyAnnotations(out, { track: req.source, keys: req.keys });
  } else if (req.chords.length) {
    const prior = chordLabelsAt(song, req.source, req.chords);
    out = saveHarmonyAnnotations(out, { track: req.source, chords: req.chords.map((c, i) => ({ ...c, symbol: prior[i]! })) });
  }
  const track = result.tracks[0]!;
  const trackName = out.tracks.find((t) => t.id === track)?.name ?? track;
  const { fromBar, toBar } = 'trackId' in range ? { fromBar: range.from.bar, toBar: range.to.bar } : range;
  const bits = [`Harmony written to ${trackName}, bars ${fromBar + 1}–${toBar + 1}.`];
  if (result.overwritten) bits.push(`Replaced ${result.overwritten} beat${result.overwritten === 1 ? '' : 's'}.`);
  if (result.dropped)
    bits.push(
      `${result.dropped} note${result.dropped === 1 ? '' : 's'} couldn’t be played there and ${result.dropped === 1 ? 'was' : 'were'} left out.`,
    );
  if (result.warnings.some((w) => w.code === 'W114')) bits.push('Some notes clash with the chords (see the warnings).');
  return { song: out, firstChangedBar: result.firstChangedBar, track, trackName, fromBar, toBar, message: bits.join(' '), result };
}

/** What a voice is, in words: "a 3rd above", "a 5th below", "4 semitones above". */
export function describeVoice(v: HarmonyVoice): string {
  const dir = v.direction === 'below' ? 'below' : 'above';
  if (v.semitones !== undefined) return `${v.semitones} semitone${v.semitones === 1 ? '' : 's'} ${dir}`;
  const n = v.interval ?? 3;
  if (n === 1) return 'the unison';
  if (n === 8) return `an octave ${dir}`;
  return `a ${voiceName(v)
    .replace(/^Harmony \(/, '')
    .replace(/s?( below)?\)$/, '')} ${dir}`;
}

/** The prompt "Refine with Claude" copies: the harmony is already written, Claude improves it. */
export function refinePrompt(song: Song, o: HarmonizeOutcome, req: HarmonizeRequest): string {
  const bars = writtenBars(song);
  const where = (bar: number) => `${bars[bar]?.sectionName ?? '?'} bar ${(bars[bar]?.sectionBar ?? 0) + 1}`;
  const span = o.fromBar === o.toBar ? where(o.fromBar) : `${where(o.fromBar)} to ${where(o.toBar)}`;
  const src = song.tracks.find((t) => t.id === req.source)?.name ?? req.source;
  return (
    `In ${PRODUCT_NAME}, "${song.meta.title}" now has a harmony line on the "${o.trackName}" track for the "${src}" track, ${span}: ` +
    `${describeVoice(req.voice)}, written by the app's own rules. Refine it. Read the melody and the harmony with get_selection ` +
    `and analyze_harmony (when the song has a key or chords, trust them), keep it playable on the guitar, and change only the ` +
    `"${o.trackName}" track with patch_song. Use other intervals where they sound better (4ths and 5ths on strong beats, ` +
    'unison or octave at phrase ends, drop out on fast runs), and tell me what you changed.'
  );
}
