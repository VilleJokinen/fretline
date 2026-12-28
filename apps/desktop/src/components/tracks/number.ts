/** Numbers in the fields of a take or an audio file, as they are written and typed. */

/** "−12", "+3.5", "0": with a real minus, and no more than one decimal. */
export function signed(ms: number, plus = false): string {
  const n = Math.round(ms * 10) / 10;
  return `${n < 0 ? '−' : plus && n > 0 ? '+' : ''}${Math.abs(n)}`;
}

/** What was typed, with a comma or a point, either minus, and a unit after it or not. NaN when it isn't a number. */
export function typedNumber(text: string): number {
  const m = /^([-−+]?)\s*(\d+(?:[.,]\d*)?|[.,]\d+)\s*(?:ms|s|bpm)?$/i.exec(text.trim());
  return m ? Number(m[2]!.replace(',', '.')) * (m[1] === '-' || m[1] === '−' ? -1 : 1) : NaN;
}
