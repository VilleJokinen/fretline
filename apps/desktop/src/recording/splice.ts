/**
 * Punch-in (docs/16#recording-flow): a new take that is the base take with a
 * song-time range replaced by a new recording, with equal-power crossfades.
 *
 * Positions here are "raw" take time: a take's sample i is at startMs + i/rate,
 * before its user offset. Both inputs share the base take's offset, so splicing
 * in raw time keeps them lined up exactly as they play.
 */

export interface Clip {
  samples: Float32Array;
  /** Raw time (ms) of samples[0]. */
  startMs: number;
}

export const PUNCH_FADE_MS = 10;

/**
 * Replace [fromMs, toMs) (raw time) of `base` with `rec`. The result covers both the base and
 * the range, so a punch past either end of the base extends it (silence where neither has audio).
 */
export function splice(base: Clip, rec: Clip, fromMs: number, toMs: number, rate: number, fadeMs = PUNCH_FADE_MS): Clip {
  if (!(toMs > fromMs)) throw new Error('empty punch range');
  const perMs = rate / 1000;
  const baseEnd = base.startMs + base.samples.length / perMs;
  const startMs = base.samples.length ? Math.min(base.startMs, fromMs) : fromMs;
  const endMs = base.samples.length ? Math.max(baseEnd, toMs) : toMs;
  const n = Math.max(0, Math.round((endMs - startMs) * perMs));
  const out = new Float32Array(n);
  const half = fadeMs / 2;
  const at = (c: Clip, t: number) => {
    const i = Math.round((t - c.startMs) * perMs);
    return i >= 0 && i < c.samples.length ? c.samples[i]! : 0;
  };
  for (let k = 0; k < n; k++) {
    const t = startMs + k / perMs;
    // 0 = base only, 1 = recording only.
    let x: number;
    if (t < fromMs - half || t >= toMs + half) x = 0;
    else if (t >= fromMs + half && t < toMs - half) x = 1;
    else if (t < fromMs + half) x = (t - (fromMs - half)) / fadeMs;
    else x = 1 - (t - (toMs - half)) / fadeMs;
    if (x <= 0) out[k] = at(base, t);
    else if (x >= 1) out[k] = at(rec, t);
    else {
      const a = (x * Math.PI) / 2;
      out[k] = at(base, t) * Math.cos(a) + at(rec, t) * Math.sin(a);
    }
  }
  return { samples: out, startMs };
}
