import { describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findRepoRoot, loadChangelog, loadLegal, parseChangelog, rename, renderMarkdown } from '../src/lib/content.ts';
import { LEGAL_PAGES, PLANS, PRICES, PRODUCT_NAME, WORKING_NAME } from '../src/site.config.ts';

const SITE = join(import.meta.dirname, '..');

describe('changelog', () => {
  const md = `# Changelog

Intro.

## [Unreleased]

### Added

- Not shipped yet.

## [1.2.0] - 2026-12-19

Summary line.

### Added

- Thing in Fretline.

### Fixed

- Bug.

## [1.1.0] - 2026-12-01

### Added

- Older thing.

[1.2.0]: https://example.com/compare/1.1.0...1.2.0
`;

  test('lists released versions only, newest first, with dates', () => {
    const releases = parseChangelog(md);
    expect(releases.map((r) => [r.version, r.date, r.id])).toEqual([
      ['1.2.0', '2026-12-19', 'v1-2-0'],
      ['1.1.0', '2026-12-01', 'v1-1-0'],
    ]);
  });

  test('renders each release with unique heading ids and drops link references', () => {
    const [a, b] = parseChangelog(md);
    expect(a!.html).toContain('<h3 id="v1-2-0-added">Added</h3>');
    expect(b!.html).toContain('<h3 id="v1-1-0-added">Added</h3>');
    expect(b!.html).not.toContain('example.com');
  });

  test('the real CHANGELOG.md parses and the working name is replaced', () => {
    const releases = loadChangelog(findRepoRoot(SITE), WORKING_NAME, 'Renamed');
    expect(releases.length).toBeGreaterThan(5);
    for (const r of releases) expect(r.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(releases.some((r) => r.html.includes('Renamed'))).toBe(true);
    expect(releases.some((r) => r.html.includes(WORKING_NAME))).toBe(false);
  });
});

describe('rename', () => {
  test('whole words only', () => {
    expect(rename('Fretline and Fretlines, .fretline', 'Fretline', 'Product')).toBe('Product and Fretlines, .fretline');
  });
  test('no-op when names match', () => {
    expect(rename('Fretline', 'Fretline', 'Fretline')).toBe('Fretline');
  });
});

describe('markdown', () => {
  test('numbers repeated heading ids', () => {
    const html = renderMarkdown('## A\n\n## A\n');
    expect(html).toContain('id="a"');
    expect(html).toContain('id="a-1"');
  });
});

describe('legal', () => {
  const root = mkdtempSync(join(tmpdir(), 'site-legal-'));

  test('null when the folder is missing', () => {
    expect(loadLegal(root, ['terms.md'], WORKING_NAME, PRODUCT_NAME)).toBeNull();
  });

  test('first existing candidate wins, case-insensitively; the top heading is dropped', () => {
    mkdirSync(join(root, 'legal'));
    writeFileSync(join(root, 'legal', 'Privacy-Policy.md'), '# Privacy Policy\n\n## Who we are\n\nFretline is made by us.\n');
    const html = loadLegal(root, ['privacy.md', 'privacy-policy.md'], WORKING_NAME, 'Product')!;
    expect(html).not.toContain('<h1');
    expect(html).toContain('<h2 id="who-we-are">Who we are</h2>');
    expect(html).toContain('Product is made by us.');
    expect(loadLegal(root, ['terms.md'], WORKING_NAME, PRODUCT_NAME)).toBeNull();
  });

  test('every legal page has a unique slug and at least one file name', () => {
    expect(new Set(LEGAL_PAGES.map((p) => p.slug)).size).toBe(LEGAL_PAGES.length);
    for (const p of LEGAL_PAGES) expect(p.files.length).toBeGreaterThan(0);
  });
});

describe('config', () => {
  test('launch price is below the normal Pro price', () => {
    expect(PRICES.proLaunch).toBeLessThan(PRICES.pro);
  });

  test('free, pro and bands plans, each with features', () => {
    expect(PLANS.map((p) => p.id)).toEqual(['free', 'pro', 'bands']);
    for (const p of PLANS) expect(p.features.length).toBeGreaterThan(0);
  });

  test('the working name appears nowhere in the site source except site.config.ts', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(astro|ts|css|md)$/.test(e.name) && e.name !== 'site.config.ts' && readFileSync(p, 'utf8').includes(WORKING_NAME))
          offenders.push(p);
      }
    };
    walk(join(SITE, 'src'));
    expect(offenders).toEqual([]);
  });
});
