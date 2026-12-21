// SPDX licence expressions: parsing, the allowlist of licences Fretline may ship, and which option of
// a dual licence we take. Shared by the notices generator (licenses/notices.ts) and its test.

/**
 * Licences a shipped component may use. All permissive or weak (file-level) copyleft, and all
 * compatible with GPL-3.0 and with a later proprietary licence (docs/25-licensing.md §2).
 * The order is our preference when a component offers a choice: plain MIT first.
 */
export const ALLOWED = [
  'MIT',
  'MIT-0',
  'Apache-2.0',
  'Apache-2.0 WITH LLVM-exception',
  'BSD-3-Clause',
  'BSD-2-Clause',
  '0BSD',
  'ISC',
  'Zlib',
  'BSL-1.0',
  'Unicode-3.0',
  'Unicode-DFS-2016',
  'CC0-1.0',
  'Unlicense',
  'BlueOak-1.0.0',
  'CDLA-Permissive-2.0',
  'MPL-2.0',
  'OFL-1.1',
] as const;

const RANK = new Map<string, number>(ALLOWED.map((id, i) => [id.toLowerCase(), i]));

/** Licences outside ALLOWED that one named component may use, with the reason (docs/25 §2). */
export const EXCEPTIONS: Record<string, { license: string; why: string }> = {
  'bun-runtime': {
    license: 'LGPL-2.1-or-later',
    why: 'JavaScriptCore/WebKit inside the Bun runtime of the standalone MCP server binary; GPL-compatible, source is public',
  },
};

/** One way to satisfy an expression: every licence in it applies (an AND). */
export type Conjunction = string[];

/** `MIT OR (Apache-2.0 AND Zlib)` → [['MIT'], ['Apache-2.0', 'Zlib']]. Also accepts the old `MIT/Apache-2.0`. */
export function parse(expr: string): Conjunction[] {
  const tokens = expr
    .replace(/\//g, ' OR ')
    .replace(/[()]/g, (p) => ` ${p} `)
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  let i = 0;
  const peek = () => tokens[i];
  function atom(): Conjunction[] {
    const t = tokens[i++];
    if (t === undefined) throw new Error(`incomplete licence expression: ${expr}`);
    if (t === '(') {
      const inner = or();
      if (tokens[i++] !== ')') throw new Error(`unbalanced licence expression: ${expr}`);
      return inner;
    }
    let id = t.replace(/\+$/, '-or-later');
    if (peek()?.toUpperCase() === 'WITH') {
      i++;
      id += ` WITH ${tokens[i++]}`;
    }
    return [[canonical(id)]];
  }
  function and(): Conjunction[] {
    let left = atom();
    while (peek()?.toUpperCase() === 'AND') {
      i++;
      const right = atom();
      left = left.flatMap((l) => right.map((r) => [...new Set([...l, ...r])]));
    }
    return left;
  }
  function or(): Conjunction[] {
    const out = and();
    while (peek()?.toUpperCase() === 'OR') {
      i++;
      out.push(...and());
    }
    return out;
  }
  const result = or();
  if (i !== tokens.length) throw new Error(`unexpected "${tokens[i]}" in licence expression: ${expr}`);
  return result;
}

/** Spelling fixes for ids seen in the wild. */
function canonical(id: string): string {
  const fixes: Record<string, string> = {
    'apache 2.0': 'Apache-2.0',
    'apache-2': 'Apache-2.0',
    bsd: 'BSD-3-Clause',
    'unicode-dfs-2016': 'Unicode-DFS-2016',
  };
  return fixes[id.toLowerCase()] ?? id;
}

export const allowed = (id: string, component?: string): boolean =>
  RANK.has(id.toLowerCase()) || (component !== undefined && EXCEPTIONS[component]?.license === id);

/**
 * The options of `expr` that the allowlist permits, best first. Empty when none does, which fails
 * the build. `component` lets an EXCEPTIONS entry through.
 */
export function choices(expr: string, component?: string): Conjunction[] {
  const score = (c: Conjunction) => Math.max(...c.map((id) => RANK.get(id.toLowerCase()) ?? ALLOWED.length));
  return parse(expr)
    .filter((c) => c.every((id) => allowed(id, component)))
    .sort((a, b) => score(a) - score(b) || a.length - b.length);
}
