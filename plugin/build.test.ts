import { afterAll, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempRoot } from '../packages/mcp-server/test/helpers.ts';
import { buildPlugin, slugProblems, type Product } from './build.ts';

const product = JSON.parse(readFileSync(join(import.meta.dir, 'product.example.json'), 'utf8')) as Product;
const tmp = tempRoot();
afterAll(tmp.cleanup);

test('plugin names follow the directory rules', () => {
  expect(slugProblems('product-name')).toEqual([]);
  expect(slugProblems('claude-tabs')).toHaveLength(1);
  expect(slugProblems('mcp')).toHaveLength(1);
  expect(slugProblems('Tabs')).toHaveLength(1);
  expect(slugProblems('-tabs')).toHaveLength(1);
});

test('builds a complete plugin folder from the placeholders', async () => {
  const out = join(tmp.root, 'plugin');
  const r = await buildPlugin(product, out);

  for (const f of [
    '.claude-plugin/plugin.json',
    '.claude-plugin/marketplace.json',
    '.mcp.json',
    'README.md',
    'LICENSE',
    'THIRD_PARTY_NOTICES.txt',
    'icon.png',
    'server/index.mjs',
  ])
    expect(existsSync(join(out, f))).toBe(true);

  const manifest = JSON.parse(readFileSync(join(out, '.claude-plugin/plugin.json'), 'utf8'));
  expect(manifest.name).toBe('product-name');
  expect(manifest.displayName).toBe('Product Name');
  expect(manifest.version).toMatch(/^\d+\.\d+\.\d+/);
  expect(manifest.privacyPolicyUrl).toBe('https://example.com/privacy');

  const mcp = JSON.parse(readFileSync(join(out, '.mcp.json'), 'utf8'));
  expect(mcp.mcpServers['product-name']).toEqual({ command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/server/index.mjs'] });

  const readme = readFileSync(join(out, 'README.md'), 'utf8');
  expect(readme).not.toMatch(/\{\{[A-Z_]+\}\}/);
  expect(readme).toContain('| `create_song` |');
  expect(readme).toContain('| `from_practice_stats` |');
  expect(readme).toContain('## Privacy policy');

  // The only blockers left with placeholder values are tool annotations still to be fixed in the server.
  expect(r.blockers.filter((b) => !/^(write )?tool /.test(b))).toEqual([]);
  expect(r.warnings.some((w) => w.includes('placeholder'))).toBe(true);
  // The bundled server is readable, not minified: a reviewer looks at it because of its size.
  expect(readFileSync(join(out, 'server/index.mjs'), 'utf8').split('\n').length).toBeGreaterThan(10_000);
}, 120_000);
