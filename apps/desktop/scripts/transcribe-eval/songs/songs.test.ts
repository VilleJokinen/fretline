import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateFull } from '../../../../../packages/song-core/src/roundtrip.ts';

const dir = dirname(fileURLToPath(import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith('.json'));

describe('transcribe-eval practice songs', () => {
  test('there are eight', () => expect(files.length).toBe(8));
  for (const f of files) {
    test(f, () => {
      const json = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      const r = validateFull(json);
      expect(r.diagnostics.filter((d) => d.severity !== 'info')).toEqual([]);
      expect(r.ok).toBe(true);
      // 30-60 s of played time
      const nBars = json.sections.reduce((a: number, s: { bars: unknown[]; repeat?: number }) => a + s.bars.length * (s.repeat ?? 1), 0);
      const secs = nBars * 4 * (60 / json.tempo);
      console.log(f, Math.round(secs), 's');
      expect(secs).toBeGreaterThanOrEqual(30);
      expect(secs).toBeLessThanOrEqual(60);
    });
  }
});
