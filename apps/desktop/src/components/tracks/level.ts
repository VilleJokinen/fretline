/** The input's level in dB, for its meters. */

export const dbOf = (peak: number): number => (peak > 0 ? 20 * Math.log10(peak) : -Infinity);

/** How much of a meter from −60 to 0 dB is filled, 0 to 1. */
export const share = (db: number): number => Math.max(0, Math.min(1, (db + 60) / 60));

/** "−12", "−∞" */
export const dbText = (db: number): string => (db < -59.5 ? '−∞' : `${db < 0 ? '−' : ''}${Math.abs(db).toFixed(0)}`);

/** What input `n` of a device with `count` of them is called. */
export const inputName = (n: number, count: number): string => (count === 2 ? `Input ${n} (${n === 1 ? 'left' : 'right'})` : `Input ${n}`);
