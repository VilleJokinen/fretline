/**
 * Speed trainer (docs/08-practice-features.md#speed-trainer): a pure state
 * machine fed one graded loop pass at a time. Speeds are playback-speed
 * fractions (1 = song tempo); the step is added in the same unit, so "+5 %"
 * means +0.05 of the song tempo, matching the speed readout.
 */

export type Grade = 'good' | 'bad' | 'ungraded';
export type AdvanceRule = 'everyPass' | 'everyN' | 'afterNGood';
export type OnBad = 'hold' | 'stepBack';
export type OnTarget = 'stop' | 'keep' | 'push';

export interface TrainerConfig {
  start: number;
  target: number;
  /** Fraction of song tempo per step, e.g. 0.05. */
  step: number;
  advance: AdvanceRule;
  /** N for `everyN` / `afterNGood`. */
  n: number;
  onBad: OnBad;
  onTarget: OnTarget;
}

export interface TrainerState {
  speed: number;
  passesAtSpeed: number;
  goodAtSpeed: number;
  reachedTarget: boolean;
  /** Pushed one step beyond the target already (`onTarget: 'push'`). */
  pushed: boolean;
  /** `onTarget: 'stop'` fired: the app stops playback. */
  done: boolean;
}

export const MAX_SPEED = 2;
const round = (x: number) => Math.round(x * 100) / 100;

export function initialState(cfg: TrainerConfig, speed = cfg.start): TrainerState {
  const s = round(speed);
  return { speed: s, passesAtSpeed: 0, goodAtSpeed: 0, reachedTarget: s >= cfg.target, pushed: false, done: false };
}

function advanceDue(state: TrainerState, cfg: TrainerConfig): boolean {
  switch (cfg.advance) {
    case 'everyPass':
      return state.passesAtSpeed >= 1;
    case 'everyN':
      return state.passesAtSpeed >= cfg.n;
    case 'afterNGood':
      return state.goodAtSpeed >= cfg.n;
  }
}

const atSpeed = (speed: number, cfg: TrainerConfig, extra: Partial<TrainerState> = {}): TrainerState => ({
  speed,
  passesAtSpeed: 0,
  goodAtSpeed: 0,
  reachedTarget: speed >= cfg.target,
  pushed: false,
  done: false,
  ...extra,
});

export function onPass(state: TrainerState, grade: Grade, cfg: TrainerConfig): TrainerState {
  if (state.done) return state;
  if (grade === 'bad' && cfg.onBad === 'stepBack') {
    const back = round(Math.max(Math.min(cfg.start, state.speed), state.speed - cfg.step));
    return atSpeed(back, cfg);
  }
  const next: TrainerState = {
    ...state,
    passesAtSpeed: state.passesAtSpeed + 1,
    goodAtSpeed: state.goodAtSpeed + (grade === 'good' ? 1 : 0),
  };
  if (!advanceDue(next, cfg)) return next;

  if (!next.reachedTarget) {
    const speed = round(Math.min(cfg.target, next.speed + cfg.step));
    return atSpeed(speed, cfg);
  }
  switch (cfg.onTarget) {
    case 'stop':
      return { ...next, done: true };
    case 'keep':
      return { ...next, passesAtSpeed: 0, goodAtSpeed: 0 };
    case 'push':
      if (next.pushed) return { ...next, passesAtSpeed: 0, goodAtSpeed: 0 };
      return atSpeed(round(Math.min(MAX_SPEED, Math.max(next.speed, cfg.target) + cfg.step)), cfg, { reachedTarget: true, pushed: true });
  }
}

/** Passes still needed before the next step, for the UI. Null once nothing more will happen. */
export function passesToNext(state: TrainerState, cfg: TrainerConfig): number | null {
  if (state.done || (state.reachedTarget && (cfg.onTarget !== 'push' || state.pushed))) return null;
  switch (cfg.advance) {
    case 'everyPass':
      return 1;
    case 'everyN':
      return Math.max(1, cfg.n - state.passesAtSpeed);
    case 'afterNGood':
      return Math.max(1, cfg.n - state.goodAtSpeed);
  }
}
