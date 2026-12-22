import { describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fillPlaceholders, findRepoRoot, loadChangelog, loadLegal, parseChangelog, rename, renderMarkdown } from '../src/lib/content.ts';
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

  test('splits the summary line from the change groups', () => {
    const [a, b] = parseChangelog(md);
    expect(a!.lead.trim()).toBe('<p>Summary line.</p>');
    expect(a!.rest).toContain('<h3 id="v1-2-0-fixed">Fixed</h3>');
    expect(a!.rest).not.toContain('Summary line');
    expect(a!.items).toBe(2);
    expect(b!.lead).toBe('');
    expect(b!.items).toBe(1);
  });

  test('the real CHANGELOG.md parses and the working name is replaced', () => {
    const releases = loadChangelog(findRepoRoot(SITE), WORKING_NAME, 'Renamed');
    expect(releases.length).toBeGreaterThan(5);
    for (const r of releases) expect(r.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(releases.some((r) => r.html.includes('Renamed'))).toBe(true);
    expect(releases.some((r) => r.html.includes(WORKING_NAME))).toBe(false);
  });

  // Merges resolve CHANGELOG conflicts by keeping both sides; these catch what that can leave behind and
  // what would break the site's changelog page (duplicate anchors, versions out of order).
  test('the real CHANGELOG.md has one Unreleased section, no conflict markers and versions newest first', () => {
    const md = readFileSync(join(findRepoRoot(SITE), 'CHANGELOG.md'), 'utf8');
    expect(md.match(/^## \[Unreleased\]/gm)?.length).toBe(1);
    expect(md).not.toMatch(/^(<{7}|={7}|>{7})( |$)/m);
    const releases = parseChangelog(md);
    const ids = releases.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    const key = (v: string) => v.split(/[.-]/).slice(0, 3).map(Number);
    for (let i = 1; i < releases.length; i++) {
      const [a, b] = [key(releases[i - 1]!.version), key(releases[i]!.version)];
      const cmp = a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;
      expect(cmp, `${releases[i - 1]!.version} before ${releases[i]!.version}`).toBeGreaterThan(0);
    }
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

describe('placeholders', () => {
  test('fills known keys and leaves the rest', () => {
    expect(fillPlaceholders('{{A}} {{B}} {a}', { A: 'x' })).toBe('x {{B}} {a}');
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
    expect(loadLegal(root, ['terms.md'], { workingName: WORKING_NAME, productName: PRODUCT_NAME })).toBeNull();
  });

  test('first existing candidate wins, case-insensitively; the top heading is dropped', () => {
    mkdirSync(join(root, 'legal'));
    writeFileSync(join(root, 'legal', 'Privacy-Policy.md'), '# Privacy Policy\n\n## Who we are\n\nFretline is made by us.\n');
    const html = loadLegal(root, ['privacy.md', 'privacy-policy.md'], { workingName: WORKING_NAME, productName: 'Product' })!;
    expect(html).not.toContain('<h1');
    expect(html).toContain('<h2 id="who-we-are">Who we are</h2>');
    expect(html).toContain('Product is made by us.');
    expect(loadLegal(root, ['terms.md'], { workingName: WORKING_NAME, productName: PRODUCT_NAME })).toBeNull();
  });

  test('drops the first top-level heading after a banner, fills known placeholders and rewrites links', () => {
    writeFileSync(
      join(root, 'legal', 'terms.md'),
      '> **Draft.**\n\n# {{PRODUCT_NAME}} Terms\n\nContact {{SUPPORT_EMAIL}} by {{EFFECTIVE_DATE}}. See the [EULA](eula.md) and [privacy](privacy.md#rights).\n',
    );
    const html = loadLegal(root, ['terms.md'], {
      workingName: WORKING_NAME,
      productName: 'Product',
      values: { PRODUCT_NAME: 'Product', SUPPORT_EMAIL: 'help@example.com' },
      links: { 'eula.md': '/legal/eula/', 'privacy.md': '/legal/privacy/' },
    })!;
    expect(html).toContain('<blockquote>');
    expect(html).not.toContain('<h1');
    expect(html).toContain('help@example.com');
    expect(html).toContain('{{EFFECTIVE_DATE}}');
    expect(html).toContain('href="/legal/eula/"');
    expect(html).toContain('href="/legal/privacy/#rights"');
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
