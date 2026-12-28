import type { App } from '../app.svelte.ts';
import { barIndexAtTick, msToTick } from '../player/timeline.ts';
import { countInAt, countInBeatMs, type BeatPosition } from './stage.ts';

/** The count-in as it goes, for who asks every frame. The song's clock stands still during it, so it is timed from when it began. */
export class CountIn {
  private from: number | null = null;
  beats = 4;
  beatMs = 500;

  /** The beat that is heard, or null when none is counted. `latencyMs`: how much later it is heard than played. */
  at(app: App, latencyMs: number): BeatPosition | null {
    const { timeline: t, player } = app;
    if (!t?.bars.length || !player?.countingIn) {
      this.from = null;
      return null;
    }
    if (this.from === null) {
      this.from = performance.now();
      const b = t.bars[barIndexAtTick(t, msToTick(t, app.clock.now()))]!;
      this.beats = b.timeSignature[0];
      this.beatMs = countInBeatMs(b.tempo, b.timeSignature[1], app.clock.playbackSpeed);
    }
    return countInAt(performance.now() - this.from - latencyMs, this.beats, this.beatMs);
  }
}
