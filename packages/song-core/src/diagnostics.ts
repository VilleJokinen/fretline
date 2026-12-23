// Diagnostic shape (docs/04-validation.md#diagnostic-shape).

export type Severity = 'error' | 'warning' | 'info';

export interface DiagnosticLocation {
  /** Section id. */
  section?: string;
  /** 1-based bar within the section. */
  bar?: number;
  track?: string;
  /** 1-based beat within the bar, before `times` expansion. */
  beat?: number;
}

export interface Diagnostic {
  code: string;
  severity: Severity;
  /** One sentence, readable by a person and by an LLM. */
  message: string;
  /** Concrete fix suggestion. */
  hint?: string;
  /** JSON pointer into the authored (unexpanded) document. */
  path: string;
  location?: DiagnosticLocation;
  expected?: string | number;
  actual?: string | number;
}

const severityOf = (code: string): Severity => (code.startsWith('E') ? 'error' : code.startsWith('W') ? 'warning' : 'info');

/** A message quotes what it found, which in a damaged file can be thousands of characters. */
const clip = (s: string): string => (s.length > 300 ? `${s.slice(0, 299)}…` : s);

/** Collects diagnostics, de-duplicating identical code + path pairs. */
export class DiagnosticBag {
  readonly items: Diagnostic[] = [];
  private readonly seen = new Set<string>();

  add(code: string, path: string, message: string, extra: Omit<Partial<Diagnostic>, 'code' | 'path' | 'message'> = {}) {
    const key = `${code} ${path} ${extra.location?.bar ?? ''}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const d: Diagnostic = { code, severity: severityOf(code), message: clip(message), path };
    if (extra.hint !== undefined) d.hint = extra.hint;
    if (extra.location !== undefined) d.location = extra.location;
    if (extra.expected !== undefined) d.expected = extra.expected;
    if (extra.actual !== undefined) d.actual = extra.actual;
    this.items.push(d);
  }

  get hasErrors(): boolean {
    return this.items.some((d) => d.severity === 'error');
  }
}

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

/** Errors first, then warnings, then info; capped with a trailing I999. */
export function finalizeDiagnostics(items: Diagnostic[], cap: number): Diagnostic[] {
  const sorted = items
    .map((d, i) => ({ d, i }))
    .sort((a, b) => RANK[a.d.severity] - RANK[b.d.severity] || a.i - b.i)
    .map((x) => x.d);
  if (sorted.length <= cap) return sorted;
  const kept = sorted.slice(0, cap - 1);
  kept.push({
    code: 'I999',
    severity: 'info',
    message: `${sorted.length - kept.length} more diagnostics omitted; fix these first.`,
    path: '',
  });
  return kept;
}

/** JSON pointer segment escaping (RFC 6901). */
export function ptr(...parts: (string | number)[]): string {
  let out = '';
  for (const p of parts) {
    const s = String(p);
    out += '/' + (s.includes('~') || s.includes('/') ? s.replace(/~/g, '~0').replace(/\//g, '~1') : s);
  }
  return out;
}
