/**
 * Effective trainer config for a song: `meta.practice` tempos and step from
 * Song JSON first, then the user's settings (docs/08#speed-trainer).
 */
import type { TrainerSettings } from '../settings/settings.ts';
import { MAX_SPEED, type TrainerConfig } from './speedTrainer.ts';

export interface SongPractice {
  /** Song tempo in BPM. */
  tempo: number;
  startTempo?: number;
  targetTempo?: number;
  stepPercent?: number;
}

const MIN_SPEED = 0.25;
const r2 = (x: number) => Math.round(x * 100) / 100;
const fit = (x: number) => r2(Math.min(MAX_SPEED, Math.max(MIN_SPEED, x)));

export function trainerConfig(settings: TrainerSettings, grading: boolean, song?: SongPractice | null): TrainerConfig {
  const tempo = song?.tempo && song.tempo > 0 ? song.tempo : null;
  const start = fit(tempo && song?.startTempo ? song.startTempo / tempo : settings.startPercent / 100);
  let target = fit(tempo && song?.targetTempo ? song.targetTempo / tempo : settings.targetPercent / 100);
  if (target < start) target = start;
  // "After N good passes" can't work without grades: fall back to every N passes.
  const advance = !grading && settings.advance === 'afterNGood' ? 'everyN' : settings.advance;
  return {
    start,
    target,
    step: (song?.stepPercent ?? settings.step) / 100,
    advance,
    n: settings.n,
    onBad: settings.onBad,
    onTarget: settings.onTarget,
  };
}
