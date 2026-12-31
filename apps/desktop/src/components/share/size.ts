/** "34 MB", for a list of takes. */
export const mb = (n: number): string =>
  n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`;

export const counted = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
