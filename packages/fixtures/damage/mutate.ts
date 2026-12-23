// Seeded damage for the damaged-input tests (docs/11-testing.md#damaged-input). The same seed
// always gives the same bytes, so a failing case can be run again on its own.

export class Rng {
  private a: number;
  constructor(seed: number) {
    this.a = seed >>> 0;
  }
  /** 0 ≤ x < 1 (mulberry32). */
  next(): number {
    let t = (this.a = (this.a + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
  pick<T>(list: readonly T[]): T {
    return list[this.int(list.length)]!;
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
}

const EDGE_INTS = [0, 1, 0x7f, 0x80, 0xff, 0x7fff, 0x8000, 0xffff, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff];

/** Cut, flip, duplicate, swap, insert and overwrite bytes, one to four times. */
export function damageBytes(rng: Rng, input: Uint8Array): Uint8Array<ArrayBuffer> {
  let b = new Uint8Array(input);
  const times = 1 + rng.int(rng.chance(0.8) ? 2 : 8);
  for (let n = 0; n < times && b.length; n++) {
    const at = rng.int(b.length);
    const len = 1 + rng.int(rng.chance(0.8) ? 16 : Math.max(1, b.length >> 1));
    switch (rng.int(8)) {
      case 0:
        b = b.slice(0, at);
        break;
      case 1:
        b = join(b.subarray(0, at), b.subarray(at + len));
        break;
      case 2:
        b[at]! ^= 1 << rng.int(8);
        break;
      case 3:
        b = join(b.subarray(0, at + len), b.subarray(at));
        break;
      case 4: {
        const other = rng.int(b.length);
        const x = b.slice(at, at + len);
        const y = b.slice(other, other + x.length);
        b.set(y.subarray(0, b.length - at), at);
        b.set(x.subarray(0, b.length - other), other);
        break;
      }
      case 5: {
        // A 2- or 4-byte field with an edge value, either byte order.
        const width = rng.chance(0.5) ? 2 : 4;
        if (at + width > b.length) break;
        const v = new DataView(b.buffer, b.byteOffset + at, width);
        const x = rng.pick(EDGE_INTS);
        if (width === 2) v.setUint16(0, x & 0xffff, rng.chance(0.7));
        else v.setUint32(0, x, rng.chance(0.7));
        break;
      }
      case 6:
        for (let i = at; i < Math.min(b.length, at + len); i++) b[i] = rng.int(256);
        break;
      default:
        b = join(
          b.subarray(0, at),
          Uint8Array.from({ length: len }, () => rng.int(256)),
          b.subarray(at),
        );
    }
  }
  return b;
}

export function join(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const NUMBERS = [
  '0',
  '-1',
  '1',
  '3',
  '7',
  '999',
  '100000000',
  '-100000000',
  '1e308',
  '1e-308',
  '2147483648',
  '4294967295',
  '0.5',
  'NaN',
  '',
  'x',
];
const WORDS = [
  '',
  'null',
  'true',
  '-',
  '💥',
  '\u0000',
  '__proto__',
  'constructor',
  'a'.repeat(5000),
  '../..',
  '<',
  '&',
  ']]>',
  '"',
  '\\',
  '{',
  '}',
];

/** Damage for text formats (XML, alphaTex, JSON lines): numbers, words and whole pieces. */
export function damageText(rng: Rng, input: string): string {
  let s = input;
  const times = 1 + rng.int(3);
  for (let n = 0; n < times && s.length; n++) {
    const at = rng.int(s.length);
    const len = 1 + rng.int(rng.chance(0.8) ? 40 : Math.max(1, s.length >> 1));
    const kind = rng.int(9);
    if (kind <= 2) {
      const all = [...s.matchAll(/-?\d+(\.\d+)?/g)];
      if (!all.length) continue;
      const m = rng.pick(all);
      s = s.slice(0, m.index) + rng.pick(NUMBERS) + s.slice(m.index + m[0].length);
    } else if (kind === 3) s = s.slice(0, at);
    else if (kind === 4) s = s.slice(0, at) + s.slice(at + len);
    else if (kind === 5) s = s.slice(0, at) + s.slice(at, at + len).repeat(2 + rng.int(rng.chance(0.9) ? 3 : 200)) + s.slice(at + len);
    else if (kind === 6) s = s.slice(0, at) + rng.pick(WORDS) + s.slice(at + (rng.chance(0.5) ? len : 0));
    else {
      // Swap, drop or repeat a whole XML element or line.
      const pieces = s.split(/(?=<)|(?<=\n)/);
      if (pieces.length < 3) continue;
      const i = rng.int(pieces.length);
      const j = rng.int(pieces.length);
      if (kind === 7) [pieces[i], pieces[j]] = [pieces[j]!, pieces[i]!];
      else pieces.splice(i, rng.int(2), pieces[j]!);
      s = pieces.join('');
    }
  }
  return s;
}

const EDGE_VALUES: unknown[] = [
  null,
  true,
  false,
  0,
  -1,
  1,
  2,
  3,
  0.5,
  -0.5,
  64,
  65,
  999,
  100_000_000,
  -100_000_000,
  2 ** 31,
  2 ** 53,
  1e308,
  1e-308,
  '',
  ' ',
  '0',
  '-1',
  'x',
  '💥',
  '\u0000',
  '__proto__',
  'constructor',
  'toString',
  'a/b',
  '../..',
  'a'.repeat(5000),
  [],
  {},
  [null],
  [0, 0],
  [[0, 0]],
  { a: 1 },
];

type Path = (string | number)[];

function paths(x: unknown, at: Path = [], out: Path[] = []): Path[] {
  out.push(at);
  if (out.length > 4000) return out;
  if (Array.isArray(x)) x.forEach((v, i) => paths(v, [...at, i], out));
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) paths(v, [...at, k], out);
  return out;
}

/** Damage a JSON value field by field: missing, wrong type, huge, negative, duplicated, swapped. */
export function damageJson(rng: Rng, input: unknown): unknown {
  // Through JSON, so an object that appears twice becomes two: a swap could tie it into a loop.
  let root = JSON.parse(JSON.stringify(input ?? null)) as unknown;
  const times = 1 + rng.int(rng.chance(0.85) ? 2 : 6);
  for (let n = 0; n < times; n++) {
    const all = paths(root);
    const path = rng.pick(all);
    if (!path.length) {
      if (rng.chance(0.05)) root = structuredClone(rng.pick(EDGE_VALUES));
      continue;
    }
    let parent = root as Record<string | number, unknown>;
    for (const step of path.slice(0, -1)) parent = parent[step] as Record<string | number, unknown>;
    const key = path.at(-1)!;
    const old = parent[key];
    switch (rng.int(8)) {
      case 0:
        if (Array.isArray(parent)) parent.splice(key as number, 1);
        else delete parent[key];
        break;
      case 1:
      case 2:
      case 3:
        parent[key] = structuredClone(rng.pick(EDGE_VALUES));
        break;
      case 4:
        if (Array.isArray(old) && old.length) {
          const copies = rng.pick([2, 3, 17, 65, 300]);
          parent[key] = Array.from({ length: copies }, (_, i) => structuredClone(old[i % old.length]));
        } else if (Array.isArray(parent)) parent.push(structuredClone(old));
        else parent[`${key}2`] = structuredClone(old);
        break;
      case 5: {
        // Swap with another value somewhere else.
        const other = rng.pick(all);
        if (!other.length) break;
        let p2 = root as Record<string | number, unknown> | undefined;
        for (const step of other.slice(0, -1)) p2 = p2?.[step] as Record<string | number, unknown> | undefined;
        const k2 = other.at(-1)!;
        if (!p2 || typeof p2 !== 'object' || other.join('/').startsWith(path.join('/')) || path.join('/').startsWith(other.join('/')))
          break;
        const v2 = p2[k2];
        if (v2 === undefined) break;
        p2[k2] = old;
        parent[key] = v2;
        break;
      }
      case 6:
        if (typeof old === 'number') parent[key] = old * rng.pick([-1, 1000, 1e6, 0.001]) + rng.pick([0, 1, -1]);
        else if (typeof old === 'string') parent[key] = rng.chance(0.5) ? old.repeat(200) : old.slice(0, rng.int(old.length + 1));
        else parent[key] = [structuredClone(old)];
        break;
      default:
        if (old && typeof old === 'object' && !Array.isArray(old))
          (old as Record<string, unknown>)[rng.pick(['extra', 'id', 'tracks', 'beats', 'notes', 'type'])] = structuredClone(
            rng.pick(EDGE_VALUES),
          );
        else parent[key] = structuredClone(rng.pick(EDGE_VALUES));
    }
  }
  return root;
}
