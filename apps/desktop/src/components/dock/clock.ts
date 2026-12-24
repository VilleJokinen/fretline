/** Minutes and seconds: "0:07". */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const INSTRUMENT = /^((lead|rhythm|acoustic|electric|clean) )?(guitar|bass|drums|keys|piano|vocals)( \d+)?$/i;

/** A track's name inside a sentence: "Recording guitar", but "Recording Joni". */
export const trackInText = (name: string): string => (INSTRUMENT.test(name) ? name.toLowerCase() : name);
