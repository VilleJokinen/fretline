/**
 * Synthetic guitar takes for the transcription eval: Karplus–Strong plucked strings with the
 * things that make real takes hard (noise floor, mains hum, pick and fret noise, fret buzz,
 * sympathetic open strings, long decay tails, vibrato, bends, drive, delay). Deterministic per scene.
 */

export const RATE = 48_000;

export interface TruthNote {
  /** Onset, ms from the first sample. */
  ms: number;
  midi: number;
  /** Bent up this many cents, and released back if `release`. */
  bend?: number;
  release?: boolean;
  /** Played with vibrato. */
  vibrato?: boolean;
}

interface Pluck {
  t: number;
  midi: number;
  /** 0…1, linear gain. */
  vel: number;
  /** Seconds until the string is damped (default: rings until the next pluck on the string). */
  dur?: number;
  /** String index (0 = low E), so a new pluck damps the previous one on that string. */
  str?: number;
  /** Vibrato depth in cents (default 0). */
  vibrato?: number;
  /** Bend: up `cents`, starting `at` s after the pluck over `rise` s; back down from `release` s. */
  bend?: { cents: number; at: number; rise: number; release?: number };
  /** Not part of the truth (sympathetic ringing, ghost noise). */
  ghost?: boolean;
}

export interface Scene {
  name: string;
  seconds: number;
  plucks: Pluck[];
  /** White noise floor, dBFS RMS. */
  noiseDb?: number;
  /** Mains hum (50 Hz and harmonics), dBFS. */
  humDb?: number;
  /** Fret buzz amount 0…1. */
  buzz?: number;
  /** Finger squeaks between notes, per second. */
  squeaks?: number;
  /** Open strings ring along with notes they share a harmonic with. */
  sympathetic?: boolean;
  /** tanh drive (1 = clean). */
  drive?: number;
  /** Delay pedal after the drive: echo time, feedback (0…1) and wet level (linear). */
  delay?: { ms: number; feedback: number; mix: number };
  /** Decay time of a free string, s (time to −60 dB at E2; higher strings decay faster). */
  t60?: number;
  seed: number;
}

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const db = (d: number) => 10 ** (d / 20);
const OPEN = [40, 45, 50, 55, 59, 64];

/** One Karplus–Strong string pluck added into `out`. */
function pluck(out: Float32Array, p: Pluck, end: number, t60: number, buzz: number, rand: () => number): void {
  const f0 = hz(p.midi);
  const start = Math.round(p.t * RATE);
  // Loop gain per period for the decay time; higher notes lose energy faster, like real strings.
  const t60n = t60 * Math.pow(82.4 / f0, 0.45);
  const g = Math.pow(10, -3 / (t60n * f0));
  const base = RATE / f0 - 0.5;
  const size = Math.ceil(base * 1.1) + 4;
  const buf = new Float32Array(size);
  // Excitation: noise, low-passed more for soft plucks, with a pick-position comb.
  const n0 = Math.round(base);
  let lp = 0;
  const bright = 0.35 + 0.5 * p.vel;
  const exc = new Float32Array(n0);
  for (let i = 0; i < n0; i++) {
    lp += bright * (rand() * 2 - 1 - lp);
    exc[i] = lp;
  }
  const pickAt = Math.max(1, Math.round(n0 * (0.12 + 0.1 * rand())));
  for (let i = 0; i < n0; i++) buf[i] = exc[i]! - (i >= pickAt ? exc[i - pickAt]! : 0);
  let mx = 0;
  for (let i = 0; i < n0; i++) mx = Math.max(mx, Math.abs(buf[i]!));
  for (let i = 0; i < n0; i++) buf[i] = (buf[i]! / (mx || 1)) * p.vel;
  let w = n0 % size;
  let prev = 0;
  const vibHz = 5 + rand();
  const stop = Math.min(out.length, end + Math.round(0.08 * RATE));
  for (let n = start; n < stop; n++) {
    const i = n - start;
    const vib = p.vibrato ? (p.vibrato / 1200) * Math.sin((2 * Math.PI * vibHz * i) / RATE) * Math.min(1, i / RATE / 0.3) : 0;
    let bend = 0;
    if (p.bend) {
      const t = i / RATE;
      const up = Math.min(1, Math.max(0, (t - p.bend.at) / p.bend.rise));
      const down = p.bend.release !== undefined ? Math.min(1, Math.max(0, (t - p.bend.release) / p.bend.rise)) : 0;
      bend = (p.bend.cents / 1200) * (up - down);
    }
    const d = base / 2 ** (vib + bend);
    const rp = (w - d + size * 4) % size;
    const r0 = Math.floor(rp);
    const fr = rp - r0;
    const y = buf[r0 % size]! * (1 - fr) + buf[(r0 + 1) % size]! * fr;
    // Damped after `end` (a finger or the next pluck): ~25 ms release.
    const loss = n >= end ? 0.996 : g;
    const v = loss * 0.5 * (y + prev);
    prev = y;
    buf[w] = v;
    w = (w + 1) % size;
    let s = y;
    if (buzz > 0) {
      // Fret buzz: the string slaps the fret near its peaks, a noisy, clipped edge.
      const c = 0.6 * p.vel;
      const over = Math.abs(y) - c;
      if (over > 0) s += buzz * Math.sign(y) * over * (2 + 4 * rand());
    }
    out[n]! += s;
  }
  // Pick noise: a few ms of broadband click.
  for (let i = 0; i < 0.004 * RATE && start + i < out.length; i++)
    out[start + i]! += 0.08 * p.vel * (rand() * 2 - 1) * (1 - i / (0.004 * RATE));
}

/** A finger squeak: band-passed noise sweeping 1.5→4 kHz. */
function squeak(out: Float32Array, t: number, level: number, rand: () => number): void {
  const start = Math.round(t * RATE);
  const len = Math.round((0.06 + 0.06 * rand()) * RATE);
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < len && start + i < out.length; i++) {
    const fc = 1500 + 2500 * (i / len);
    const r = 0.985;
    const a1 = -2 * r * Math.cos((2 * Math.PI * fc) / RATE);
    const x = rand() * 2 - 1;
    const y = x - a1 * y1 - r * r * y2;
    y2 = y1;
    y1 = y;
    out[start + i]! += level * 0.05 * y * Math.sin((Math.PI * i) / len);
  }
}

export function render(scene: Scene): { samples: Float32Array; truth: TruthNote[] } {
  const rand = rng(scene.seed);
  const out = new Float32Array(Math.round(scene.seconds * RATE));
  const t60 = scene.t60 ?? 4;
  const plucks = [...scene.plucks];
  if (scene.sympathetic) {
    for (const p of scene.plucks) {
      if (p.ghost) continue;
      for (const o of OPEN) {
        if (o === p.midi) continue;
        const d = p.midi - o;
        // Open strings whose fundamental or 2nd/3rd harmonic is a harmonic of the note.
        if (d === 12 || d === 19 || d === 24 || d === -12 || d === 7 || d === -7 || d === 5)
          plucks.push({ t: p.t + 0.03, midi: o, vel: p.vel * (0.05 + 0.05 * rand()), ghost: true, dur: 1.5 });
      }
    }
  }
  // When each string is damped: its next pluck, or the pluck's own duration.
  const sorted = plucks.map((p, i) => ({ p, i })).sort((a, b) => a.p.t - b.p.t);
  for (const { p } of sorted) {
    let end = p.dur !== undefined ? p.t + p.dur : scene.seconds;
    if (p.str !== undefined && !p.ghost) {
      const next = sorted.find((q) => q.p.str === p.str && !q.p.ghost && q.p.t > p.t);
      if (next) end = Math.min(end, next.p.t);
    }
    pluck(out, p, Math.round(end * RATE), t60, scene.buzz ?? 0, rand);
  }
  if (scene.squeaks) {
    const n = Math.round(scene.squeaks * scene.seconds);
    for (let i = 0; i < n; i++) squeak(out, rand() * scene.seconds, 0.5 + rand(), rand);
  }
  if ((scene.drive ?? 1) > 1) {
    const d = scene.drive!;
    for (let i = 0; i < out.length; i++) out[i] = Math.tanh(d * out[i]!) / Math.tanh(d);
  }
  if (scene.delay) {
    // Feedback delay line: each echo is the previous one times feedback, added at `mix`.
    const d = Math.round((scene.delay.ms / 1000) * RATE);
    const line = new Float32Array(out.length);
    for (let i = d; i < out.length; i++) line[i] = out[i - d]! + scene.delay.feedback * line[i - d]!;
    for (let i = 0; i < out.length; i++) out[i]! += scene.delay.mix * line[i]!;
  }
  // Normalize the playing to −6 dBFS peak, then add the room: noise and hum.
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  const gain = db(-6) / (peak || 1);
  for (let i = 0; i < out.length; i++) out[i]! *= gain;
  if (scene.noiseDb !== undefined) {
    const a = db(scene.noiseDb) * Math.sqrt(3);
    for (let i = 0; i < out.length; i++) out[i]! += a * (rand() * 2 - 1);
  }
  if (scene.humDb !== undefined) {
    const a = db(scene.humDb);
    for (let i = 0; i < out.length; i++) {
      const t = i / RATE;
      out[i]! +=
        a *
        (Math.sin(2 * Math.PI * 50 * t) +
          0.5 * Math.sin(2 * Math.PI * 100 * t) +
          0.3 * Math.sin(2 * Math.PI * 150 * t) +
          0.2 * Math.sin(2 * Math.PI * 250 * t));
    }
  }
  const truth = scene.plucks
    .filter((p) => !p.ghost)
    .map((p) => ({
      ms: p.t * 1000,
      midi: p.midi,
      ...(p.bend ? { bend: p.bend.cents, release: p.bend.release !== undefined } : {}),
      ...((p.vibrato ?? 0) >= 20 ? { vibrato: true } : {}),
    }))
    .sort((a, b) => a.ms - b.ms || a.midi - b.midi);
  return { samples: out, truth };
}

// ── Scenes ──────────────────────────────────────────────────────────────

/** Which string (0 = low E) plays a pitch in the lowest position. */
function stringOf(midi: number): number {
  for (let s = 5; s >= 0; s--) if (midi >= OPEN[s]!) return s;
  return 0;
}

function melody(start: number, step: number, notes: number[], vel = 0.8, rand = rng(1)): Pluck[] {
  return notes.map((midi, i) => ({
    t: start + i * step + (rand() - 0.5) * 0.012,
    midi,
    vel: vel * (0.8 + 0.4 * rand()),
    str: stringOf(midi),
  }));
}

/** Strummed chord, low to high strings, `spread` s between strings. */
function strum(t: number, notes: number[], vel: number, dur: number, rand: () => number, spread = 0.012): Pluck[] {
  return notes.map((midi, i) => ({ t: t + i * spread, midi, vel: vel * (0.75 + 0.3 * rand()), dur, str: i }));
}

const RIFF = [
  52, 55, 57, 59, 62, 64, 62, 59, 57, 55, 52, 50, 48, 47, 45, 43, 40, 43, 45, 47, 48, 52, 55, 60, 64, 67, 69, 72, 71, 67, 64, 60,
];
const CHORDS: number[][] = [
  [43, 47, 50, 55, 59, 67], // G
  [48, 52, 55, 60, 64], // C
  [50, 57, 62, 66], // D
  [40, 47, 52, 55, 59, 64], // Em
  [40, 47, 52], // E5 with octave
  [45, 52, 57], // A5 with octave
  [45, 52, 57, 61, 64], // A
  [41, 48, 53, 57, 60, 65], // F barre
];

export function scenes(): Scene[] {
  const r = rng(7);
  const list: Scene[] = [];

  list.push({ name: 'melody-clean', seconds: 11, seed: 11, noiseDb: -70, plucks: melody(0.5, 0.3, RIFF, 0.8, r) });

  list.push({
    name: 'melody-noisy',
    seconds: 13,
    seed: 12,
    noiseDb: -48,
    humDb: -40,
    squeaks: 0.6,
    buzz: 0.15,
    // 2 s of room before the first note: a noise-floor estimate has something to read.
    plucks: melody(2, 0.3, RIFF, 0.8, r),
  });

  const fast: number[] = [];
  for (let i = 0; i < 48; i++) fast.push([40, 43, 45, 47, 45, 43, 45, 45][i % 8]! + (i >= 24 ? 12 : 0));
  list.push({ name: 'fast-16ths', seconds: 7.5, seed: 13, noiseDb: -60, plucks: melody(0.4, 60 / 140 / 4, fast, 0.8, r) });

  const strums: Pluck[] = [];
  for (let i = 0; i < 16; i++) strums.push(...strum(0.5 + i * 0.8, CHORDS[i % CHORDS.length]!, 0.8, 0.75, r));
  list.push({ name: 'chords-strum', seconds: 14, seed: 14, noiseDb: -60, sympathetic: true, plucks: strums });

  const arp: Pluck[] = [];
  for (let b = 0; b < 8; b++) {
    const ch = CHORDS[b % 4]!;
    const order = [0, 2, 1, 3, 2, ch.length - 1, 3, 1].map((k) => Math.min(k, ch.length - 1));
    order.forEach((k, i) => arp.push({ t: 0.5 + b * 1.6 + i * 0.2, midi: ch[k]!, vel: 0.6 + 0.3 * r(), str: k }));
  }
  list.push({ name: 'arpeggio-letring', seconds: 14.5, seed: 15, noiseDb: -60, t60: 6, sympathetic: true, plucks: arp });

  const dyn = melody(0.5, 0.35, RIFF.slice(0, 24), 0.8, r).map((p, i) => ({ ...p, vel: i % 3 === 2 ? 0.08 : p.vel }));
  list.push({ name: 'dynamics', seconds: 9.5, seed: 16, noiseDb: -58, buzz: 0.25, t60: 6, plucks: dyn });

  const crunch: Pluck[] = [...melody(0.5, 0.25, RIFF.slice(0, 16), 0.8, r)];
  for (let i = 0; i < 6; i++) crunch.push(...strum(4.8 + i * 0.5, CHORDS[4 + (i % 2)]!, 0.8, 0.4, r, 0.006));
  list.push({ name: 'crunch', seconds: 8.5, seed: 17, noiseDb: -55, drive: 5, plucks: crunch });

  const vib: Pluck[] = [52, 57, 59, 64, 62, 60, 59, 57].map((midi, i) => ({
    t: 0.5 + i * 1.2,
    midi,
    vel: 0.8,
    str: stringOf(midi),
    vibrato: 35,
  }));
  list.push({ name: 'vibrato-sustain', seconds: 10.5, seed: 18, noiseDb: -60, t60: 8, plucks: vib });

  // Phrases with pauses full of handling noise: muted-string thumps, squeaks, hum. What an
  // input deadzone is for.
  const gaps: Pluck[] = [];
  for (let ph = 0; ph < 3; ph++) {
    const t0 = 1 + ph * 4.5;
    gaps.push(...melody(t0, 0.25, RIFF.slice(ph * 8, ph * 8 + 8), 0.8, r));
    for (let k = 0; k < 5; k++)
      gaps.push({
        t: t0 + 2.3 + k * 0.4 + 0.1 * r(),
        midi: OPEN[Math.floor(r() * 6)]! + Math.floor(r() * 5),
        vel: 0.15 + 0.2 * r(),
        dur: 0.03,
        ghost: true,
      });
  }
  list.push({ name: 'gaps-handling', seconds: 14.5, seed: 19, noiseDb: -58, humDb: -48, squeaks: 1.5, plucks: gaps });

  // Delay pedal: short notes with clear echoes between them, and a legato line with a longer,
  // quieter delay. The echoes repeat the pitch with no pick attack.
  const stacc = melody(0.5, 0.45, RIFF.slice(0, 20), 0.8, r).map((p) => ({ ...p, dur: 0.18 }));
  list.push({ name: 'delay-staccato', seconds: 10.5, seed: 20, noiseDb: -60, delay: { ms: 300, feedback: 0.4, mix: 0.5 }, plucks: stacc });
  const leg = melody(0.5, 0.3, RIFF.slice(4, 28), 0.8, r);
  list.push({ name: 'delay-legato', seconds: 9.5, seed: 21, noiseDb: -60, delay: { ms: 450, feedback: 0.35, mix: 0.35 }, plucks: leg });

  // Lead playing: bends (half, full, 1½, some released), vibrato, and plain notes between them.
  const lead: Pluck[] = [];
  const kinds: (Partial<Pluck> | null)[] = [
    { bend: { cents: 200, at: 0.12, rise: 0.12 } },
    null,
    { bend: { cents: 100, at: 0.1, rise: 0.08, release: 0.5 } },
    { vibrato: 40 },
    null,
    { bend: { cents: 200, at: 0.15, rise: 0.15, release: 0.6 } },
    { bend: { cents: 300, at: 0.1, rise: 0.2 } },
    null,
    { vibrato: 30 },
    { bend: { cents: 100, at: 0.12, rise: 0.1 } },
    null,
    { bend: { cents: 200, at: 0.1, rise: 0.12 } },
  ];
  const leadNotes = [64, 62, 67, 69, 64, 62, 59, 57, 64, 67, 69, 62];
  kinds.forEach((k, i) =>
    lead.push({ t: 0.5 + i * 1.0 + (r() - 0.5) * 0.01, midi: leadNotes[i]!, vel: 0.8, str: i % 2 ? 1 : 2, dur: 0.9, ...(k ?? {}) }),
  );
  list.push({ name: 'lead-bends', seconds: 13, seed: 22, noiseDb: -60, t60: 6, plucks: lead });

  return list;
}
