/** The speed as beats a minute. It is kept in whole per cent, so not every number of beats can be had. */
const bpmAt = (tempo: number, percent: number) => Math.round((tempo * percent) / 100);

/** The per cent that comes nearest to `bpm`. */
export const percentFor = (tempo: number, bpm: number): number => Math.round((bpm / tempo) * 100);

/** The next per cent up (1) or down (-1) that is another number of beats, or `percent` when there is none in the range. */
export function nextPercent(tempo: number, percent: number, by: 1 | -1, min: number, max: number): number {
  for (let p = percent + by; p >= min && p <= max; p += by) if (bpmAt(tempo, p) !== bpmAt(tempo, percent)) return p;
  return percent;
}
