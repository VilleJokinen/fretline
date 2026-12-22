import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadPosts, parseFrontMatter } from '../src/lib/content.ts';
import { COMPARISON } from '../src/site.config.ts';
import { CARDS } from '../scripts/og-images.ts';
import { SHOTS_DIR, WEBP_WIDTHS, webpName } from '../scripts/webp.ts';

const SITE = join(import.meta.dirname, '..');

describe('blog posts', () => {
  test('front matter is split from the body', () => {
    const { data, body } = parseFrontMatter("---\ntitle: 'A: b'\ndraft: true\n---\n\nHello\n");
    expect(data).toEqual({ title: 'A: b', draft: 'true' });
    expect(body.trim()).toBe('Hello');
    expect(parseFrontMatter('No front matter').data).toEqual({});
  });

  test('drafts stay out of a normal build, placeholders are filled, newest first', () => {
    const dir = mkdtempSync(join(tmpdir(), 'site-posts-'));
    writeFileSync(join(dir, 'old.md'), '---\ntitle: Old\ndate: 2026-01-01\n---\n# Old\n\nBody of {{PRODUCT}}.\n');
    writeFileSync(join(dir, 'new.md'), '---\ntitle: New {{PRODUCT}}\ndate: 2026-12-01\n---\nNew.\n');
    writeFileSync(join(dir, 'wip.md'), '---\ntitle: Wip\ndraft: true\n---\nWip.\n');
    const live = loadPosts(dir, { PRODUCT: 'Thing' }, false);
    expect(live.map((p) => p.slug)).toEqual(['new', 'old']);
    expect(live[0]!.title).toBe('New Thing');
    expect(live[1]!.html).toContain('Body of Thing.');
    expect(live[1]!.html).not.toContain('<h1'); // the page shows the title itself
    expect(loadPosts(dir, {}, true).map((p) => p.slug)).toEqual(['wip', 'new', 'old']);
  });

  test('the launch post is a draft until launch day', () => {
    const posts = loadPosts(join(SITE, 'src/blog'), {}, true);
    expect(posts.find((p) => p.slug === 'launch')?.draft).toBe(true);
  });
});

describe('plan comparison', () => {
  const rows = COMPARISON.flatMap((g) => g.rows);
  test('loops, slowing down and the speed trainer stay free', () => {
    for (const f of ['Loop any bars or a whole section', 'Slow down and speed up', 'Speed trainer']) {
      expect(rows.find((r) => r.feature === f)?.free).toBe(true);
    }
  });
  test('no feature is listed twice', () => {
    expect(new Set(rows.map((r) => r.feature)).size).toBe(rows.length);
  });
});

test('every Open Graph image is generated', () => {
  for (const c of CARDS) expect(existsSync(join(SITE, 'public/og', `${c.file}.png`))).toBe(true);
});

describe('sitemap routes', () => {
  test('page files map to their URLs; dynamic routes and the 404 page are left out', async () => {
    const { routeFromFile } = await import('../src/lib/routes.ts');
    expect(routeFromFile('/pages/index.astro')).toBe('/');
    expect(routeFromFile('/pages/press.astro')).toBe('/press/');
    expect(routeFromFile('/pages/pricing/index.astro')).toBe('/pricing/');
    expect(routeFromFile('/pages/pricing/compare.astro')).toBe('/pricing/compare/');
    expect(routeFromFile('/pages/blog/[slug].astro')).toBeNull();
    expect(routeFromFile('/pages/404.astro')).toBeNull();
    expect(routeFromFile('/pages/sitemap.xml.ts')).toBeNull();
  });
});

describe('screenshots', () => {
  test('every screenshot has its WebP copies (bun run site:webp)', () => {
    const pngs = readdirSync(SHOTS_DIR).filter((f) => f.endsWith('.png'));
    expect(pngs.length).toBeGreaterThan(0);
    for (const png of pngs) {
      for (const w of WEBP_WIDTHS) {
        const file = join(SHOTS_DIR, webpName(png, w));
        expect(existsSync(file)).toBe(true);
        const head = readFileSync(file).subarray(0, 12).toString('latin1');
        expect(head.startsWith('RIFF') && head.endsWith('WEBP')).toBe(true);
      }
    }
  });
});
