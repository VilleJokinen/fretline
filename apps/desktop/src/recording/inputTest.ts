/**
 * "Test your input" (docs/16#test-your-input): a few seconds of silence, then a few seconds of
 * playing, judged from the level reports. Says whether anything arrives, on which input, whether
 * it clips, is too quiet or too noisy, and what to change.
 */
import type { InputChannel } from '../settings/settings.ts';
import { PRODUCT_NAME } from '../product.ts';

/** One level report (recorder:level): peak and RMS of the take's channel, and each input's peak. */
export interface LevelSample {
  peak: number;
  rms: number;
  channels?: number[];
}

/** At or above this a sample counts as clipped (−0.2 dBFS: integer inputs top out just under 1). */
export const CLIP = 0.977;
export const QUIET_MS = 2000;
export const PLAY_MS = 5000;

export type Verdict = 'silent' | 'otherInput' | 'clipping' | 'quiet' | 'noisy' | 'good';

export interface TestResult {
  verdict: Verdict;
  /** One line: what was found. */
  title: string;
  /** What to do about it. */
  detail: string;
  /** Loudest peak while playing, dBFS. */
  peakDb: number;
  /** Noise while not playing (RMS), dBFS. */
  noiseDb: number;
  /** An input (1-based) the guitar seems to be on, when it isn't the one recorded. */
  suggest?: number;
}

export const db = (x: number): number => (x > 0 ? 20 * Math.log10(x) : -120);
const fmt = (d: number): string => `${d <= -119 ? '−∞' : (d < 0 ? '−' : '') + Math.abs(Math.round(d))} dB`;

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1]!;
}

/** The loudest input while playing, and how far above the rest (dB), from the per-input peaks. */
function loudestInput(play: LevelSample[]): { index: number; peak: number; margin: number } | null {
  const n = Math.max(0, ...play.map((l) => l.channels?.length ?? 0));
  if (n < 2) return null;
  const peaks = Array.from({ length: n }, (_, i) => Math.max(0, ...play.map((l) => l.channels?.[i] ?? 0)));
  let index = 0;
  for (let i = 1; i < n; i++) if (peaks[i]! > peaks[index]!) index = i;
  const rest = Math.max(0, ...peaks.filter((_, i) => i !== index));
  return { index, peak: peaks[index]!, margin: db(peaks[index]!) - db(rest) };
}

/** Which input number (1-based) the take records, or null for the mix. */
export function recordedInput(channel: InputChannel, channels: number): number | null {
  if (channel === 'mix') return channels === 1 ? 1 : null;
  return channel <= channels ? channel : channels === 1 ? 1 : null;
}

export function judgeInputTest(quiet: LevelSample[], play: LevelSample[], channel: InputChannel, channels: number): TestResult {
  const peak = Math.max(0, ...play.map((l) => l.peak));
  const peakDb = db(peak);
  const noiseDb = db(median(quiet.map((l) => l.rms)));
  const quietPeakDb = db(median(quiet.map((l) => l.peak)));
  const base = { peakDb, noiseDb };
  const loud = loudestInput(play);
  const recorded = recordedInput(channel, channels);
  const other = loud && db(loud.peak) > -50 && loud.index + 1 !== recorded ? loud.index + 1 : null;

  if (peakDb < -50) {
    if (other)
      return {
        ...base,
        verdict: 'otherInput',
        suggest: other,
        title: `Nothing on ${recorded ? `input ${recorded}` : 'the mix'}, but input ${other} hears you.`,
        detail: `Record from input ${other}.`,
      };
    return {
      ...base,
      verdict: 'silent',
      title: `Nothing reaches ${PRODUCT_NAME}.`,
      detail:
        'Check that the guitar is plugged into the interface and its input gain is up, that this is the right input device, and that Windows lets desktop apps use the microphone (Settings → Privacy & security → Microphone).',
    };
  }
  // Mixing an interface's inputs halves the guitar and adds the other inputs' noise.
  if (other && (recorded !== null || loud!.margin >= 12))
    return {
      ...base,
      verdict: 'otherInput',
      suggest: other,
      title: recorded ? `Your guitar is on input ${other}, not input ${recorded}.` : `Your guitar is on input ${other}.`,
      detail: recorded
        ? `Record from input ${other}.`
        : `Record from input ${other} alone: mixing all inputs makes it quieter and adds the others' noise.`,
    };
  if (peak >= CLIP)
    return {
      ...base,
      verdict: 'clipping',
      title: `Too loud: the input clipped (peaks at ${fmt(peakDb)}).`,
      detail:
        'Turn the gain knob on the interface down until the meter stays out of the red when you play your hardest. Clipping can’t be fixed afterwards.',
    };
  if (peakDb < -24)
    return {
      ...base,
      verdict: 'quiet',
      title: `Quiet: peaks only reach ${fmt(peakDb)}.`,
      detail:
        'Turn the gain knob on the interface up until your hardest playing peaks around −12 to −6 dB. Quiet takes are noisy and are harder to write as tab.',
    };
  if (noiseDb > -55 && peakDb - quietPeakDb < 30)
    return {
      ...base,
      verdict: 'noisy',
      title: `Noisy: ${fmt(noiseDb)} of noise when you're not playing.`,
      detail:
        'Turn down a noisy amp or pedal (high gain, fuzz), move away from the screen or other power supplies (hum), and mute the strings with your hand. A noise gate patch helps.',
    };
  return {
    ...base,
    verdict: 'good',
    title: `Good level: peaks at ${fmt(peakDb)}, noise ${fmt(noiseDb)}.`,
    detail: 'Ready to record.',
  };
}
