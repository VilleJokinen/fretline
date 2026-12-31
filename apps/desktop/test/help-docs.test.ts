import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { PRODUCT_NAME } from '../../../product-name.ts';

/**
 * docs/help quotes the app's recording messages so users can search for what they see
 * (docs/help/README.md). Every quoted message must still be in the source: the parts between
 * "…", N/M, numbers and brackets have to appear word for word.
 */
const norm = (s: string) => s.replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
const source = norm(
  [
    'recording/faults.ts',
    'recording/inputTest.ts',
    'recording/calibrate.ts',
    'recording/session.svelte.ts',
    ...['InputPart', 'TimingPart', 'InputCard'].map((part) => `components/tracks/${part}.svelte`),
    'components/notices/TakeNotice.svelte',
  ]
    .map((f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'))
    .join('\n')
    .replace(/\$?\{PRODUCT_NAME\}/g, PRODUCT_NAME),
);
const page = norm(readFileSync(new URL('../../../docs/help/recording-troubleshooting.md', import.meta.url), 'utf8'));

/** Quoted messages in headings (### "…") and in bold table cells (**"…"**). */
const quotes = [...page.matchAll(/^### "(.+)"\s*$/gm), ...page.matchAll(/\*\*"(.+?)"\*\*/g)].map((m) => m[1]!);

describe('help pages', () => {
  test('find the quoted messages', () => {
    expect(quotes.length).toBeGreaterThan(20);
  });

  test.each(quotes)('"%s" is what the app says', (q) => {
    const parts = q
      .split(/…|\bN\b|\bM\b|\b\d+\b|[()]/)
      .map((p) => p.trim())
      .filter((p) => p.length >= 6);
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) expect(source).toContain(p);
  });
});
