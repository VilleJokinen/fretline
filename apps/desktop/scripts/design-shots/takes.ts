/**
 * Takes that look and sound like the demo song being played: every note of its tab as a plucked string, a little
 * louder, softer, earlier or later than written, the same way every time. Nothing is recorded for them.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface Beat {
  d: number;
  times?: number;
  tuplet?: [number, number];
  notes?: { s: number; f: number; tech?: string[] }[];
}
interface DemoSong {
  tempo: number;
  tracks: { id: string; tuning?: string[] }[];
  sections: { id: string; bars: { tracks: Record<string, { beats: Beat[] } | undefined> }[] }[];
  arrangement: string[];
}
const demo = JSON.parse(readFileSync(join(import.meta.dirname, 'harbour-lights.json'), 'utf8')) as DemoSong;

/** What the stand-in for a microphone calls itself. */
export const INPUT = 'USB interface';
/** The rate the app keeps takes at. */
const RATE = 48_000;
const BEAT_MS = 60_000 / demo.tempo;
const BAR_MS = 4 * BEAT_MS;
const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const midi = (note: string) => SEMITONES[note[0]!]! + 12 * (Number(note.slice(1)) + 1);

/** The bars `from` to `to` (as the app numbers them) of a track, as a mono WAV of 16 bits. */
function played(track: string, from: number, to: number, seed: number): Buffer {
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const tuning = demo.tracks.find((t) => t.id === track)!.tuning!.map(midi);
  const bars = demo.arrangement.flatMap((id) => demo.sections.find((s) => s.id === id)!.bars);
  const sound = new Float32Array(Math.round(((to - from + 1) * BAR_MS * RATE) / 1000));
  for (let bar = from; bar <= to; bar++) {
    let at = (bar - from) * BAR_MS;
    for (const beat of bars[bar - 1]!.tracks[track]?.beats ?? []) {
      const long = ((BEAT_MS * 4) / beat.d) * (beat.tuplet ? beat.tuplet[1] / beat.tuplet[0] : 1);
      for (let i = 0; i < (beat.times ?? 1); i++, at += long) {
        const start = Math.max(0, Math.round(((at + 3 + 10 * random()) * RATE) / 1000));
        const level = 0.55 + 0.45 * random();
        for (const { s, f, tech } of beat.notes ?? []) {
          const hz = 440 * 2 ** ((tuning[s - 1]! + f - 69) / 12);
          const muted = tech?.includes('pm');
          const samples = Math.min((long * (muted ? 0.8 : 0.98) * RATE) / 1000, sound.length - start);
          for (let n = 0; n < samples; n++) {
            const t = n / RATE;
            // The string's first overtones; the higher ones die sooner.
            let y = 0;
            for (let k = 1; k <= 6; k++) y += (Math.sin(2 * Math.PI * hz * k * t) * Math.exp(-t * (muted ? 14 : 1.6) * (1 + 0.35 * k))) / k;
            sound[start + n]! += y * level * Math.min(1, n / 60) * Math.min(1, (samples - n) / 400);
          }
        }
      }
    }
  }
  const loudest = sound.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
  const wav = Buffer.alloc(44 + sound.length * 2);
  wav.write('RIFF', 0, 'latin1');
  wav.writeUInt32LE(36 + sound.length * 2, 4);
  wav.write('WAVEfmt ', 8, 'latin1');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'latin1');
  wav.writeUInt32LE(sound.length * 2, 40);
  sound.forEach((y, i) => wav.writeInt16LE(Math.round((y / loudest) * 26_000), 44 + i * 2));
  return wav;
}

/** A song's takes.json and the files it names, as base64, ready for the browser's storage. */
export interface PlayedTakes {
  index: string;
  files: [name: string, base64: string][];
}

interface Played {
  n: number;
  bars: [from: number, to: number];
  /** When it was recorded. */
  at: string;
  offsetMs?: number;
}

/** `list` on a track; the last of them is the one that plays. */
export function playedTakes(track: string, list: Played[]): PlayedTakes {
  const takes = list.map(({ n, bars: [from, to], at, offsetMs = 0 }) => {
    const id = `01TAKE${track.toUpperCase().padEnd(5, '0')}000000000000${n}A`.slice(0, 26);
    return {
      id,
      name: `Take ${n}`,
      file: `${id}.wav`,
      createdAt: at,
      startMs: (from - 1) * BAR_MS,
      offsetMs,
      durationMs: (to - from + 1) * BAR_MS,
      device: INPUT,
      bars: [from, to] as const,
      seed: n * 7919 + track.length,
    };
  });
  return {
    index: JSON.stringify({
      version: 1,
      tracks: { [track]: { active: takes.at(-1)!.id, takes: takes.map(({ bars: _b, seed: _s, ...take }) => take) } },
    }),
    files: takes.map((t) => [t.file, played(track, t.bars[0], t.bars[1], t.seed).toString('base64')]),
  };
}
