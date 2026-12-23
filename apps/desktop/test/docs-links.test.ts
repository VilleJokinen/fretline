import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { Glob } from 'bun';
import { EDIT_HELP } from '../src/editor/help.ts';
import { bindingLabel, DEFAULT_SHORTCUTS } from '../src/shortcuts/shortcuts.ts';

/**
 * What users read must not point at nothing: links and images in every Markdown file, internal links on the
 * site's pages, and the keys the user docs name. Web addresses are not fetched.
 */
const ROOT = join(import.meta.dirname, '../../..');
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const files = (pattern: string) =>
  [...new Glob(pattern).scanSync({ cwd: ROOT })]
    .map((f) => f.replaceAll('\\', '/'))
    .filter((f) => !/(^|\/)(node_modules|dist|target|test-results|playwright-report)\//.test(f))
    .sort();

const markdown = files('**/*.md');
const pages = files('apps/site/src/**/*.astro');
const userDocs = [...markdown.filter((f) => /^(README\.md|docs\/(help\/.*|setup-guide|35-pilot)\.md|apps\/site\/src\/)/.test(f)), ...pages];

const withoutCode = (md: string) => md.replace(/^\s*```[\s\S]*?^\s*```/gm, '');

/** The ids GitHub gives the headings of a Markdown file. */
function anchors(md: string): Set<string> {
  const out = new Set<string>();
  const seen = new Map<string, number>();
  for (const [, heading] of withoutCode(md).matchAll(/^#{1,6}\s+(.*?)\s*$/gm)) {
    const slug = heading!
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_\- ]/gu, '')
      .replaceAll(' ', '-');
    const n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    out.add(n ? `${slug}-${n}` : slug);
  }
  for (const [, id] of md.matchAll(/\b(?:id|name)="([^"]+)"/g)) out.add(id!);
  return out;
}

function brokenInMarkdown(file: string): string[] {
  const text = withoutCode(read(file)).replace(/`[^`\n]*`/g, 'code');
  const targets = [/\]\(<?([^)\s>]+)/g, /\b(?:src|href)="([^"]+)"/g, /^\[[^\]]+\]:\s+(\S+)/gm].flatMap((re) =>
    [...text.matchAll(re)].map((m) => m[1]!),
  );
  return targets.filter((target) => {
    // Web addresses, and {{PLACEHOLDERS}} filled in at build time.
    if (/^[a-z][a-z+.-]*:/i.test(target) || target.includes('{{')) return false;
    const [path, anchor] = target.split('#');
    const at = path ? normalize(join(dirname(file), decodeURI(path))) : file;
    const full = join(ROOT, at);
    if (!existsSync(full)) return true;
    return !!anchor && at.endsWith('.md') && statSync(full).isFile() && !anchors(readFileSync(full, 'utf8')).has(anchor);
  });
}

/** The page a site path comes from, or the file in public/. */
function sitePage(path: string): string | undefined {
  const p = path.replace(/^\/|\/$/g, '');
  const candidates = p ? [`pages/${p}.astro`, `pages/${p}/index.astro`, `pages/${p}.ts`] : ['pages/index.astro'];
  if (/^legal\/[\w-]+$/.test(p)) candidates.push('pages/legal/[slug].astro');
  return [...candidates.map((c) => `apps/site/src/${c}`), `apps/site/public/${p}`].find((c) => existsSync(join(ROOT, c)));
}

function brokenOnPage(file: string): string[] {
  const text = read(file);
  // Plain values only: `href={...}` and `src={...}` are built at run time.
  const targets = [...text.matchAll(/\b(?:href|src)="([/#][^"]*)"/g)].map((m) => m[1]!);
  return targets.filter((target) => {
    const [path, anchor] = target.split('#');
    const at = path ? sitePage(path) : file;
    if (!at) return true;
    return !!anchor && at.endsWith('.astro') && !read(at).includes(`id="${anchor}"`) && !read(at).includes(`id: '${anchor}'`);
  });
}

/** Every key press the app knows, as the docs write it. */
const known = new Set<string>([
  ...Object.values(DEFAULT_SHORTCUTS).map(bindingLabel),
  // "← → ↑ ↓" and "+ / −" list several keys under one set of modifiers.
  ...EDIT_HELP.flatMap((g) => g.rows).flatMap((r) => {
    const [, mods, keys] = /^((?:(?:Ctrl|Alt|Shift)\+)*)(.*)$/.exec(r.keys)!;
    return keys!.split(' ').map((k) => mods + k);
  }),
  // A modifier held while clicking or nudging.
  'Ctrl',
  'Shift',
  'Alt',
  // In dialogs and lists, not rebindable.
  'Tab',
]);

const KEY = /^(?:(?:Ctrl|Alt|Shift)\+)*(?:[A-Z]|[0-9]|F\d{1,2}|Space|Esc|Enter|Del|Ins|Home|Tab|Ctrl|Shift|Alt|[←→↑↓[\]=+−.-])$/;

/** Keys a text names: **Ctrl+K**, `Ctrl+Shift+E` or <kbd>Ctrl</kbd>+<kbd>K</kbd>. */
function namedKeys(text: string): string[] {
  const kbd = [...text.matchAll(/<kbd>[^<]*<\/kbd>(?:\s*\+\s*<kbd>[^<]*<\/kbd>)*/g)].map((m) =>
    [...m[0].matchAll(/<kbd>([^<]*)<\/kbd>/g)].map((k) => k[1]!.trim()).join('+'),
  );
  const marked = [...withoutCode(text).matchAll(/\*\*([^*\n]+)\*\*|`([^`\n]+)`/g)].map((m) => (m[1] ?? m[2])!);
  // "Ctrl+↑/↓" and "Alt+1…7" stand for their first key here.
  return [...kbd, ...marked].map((k) => k.split(/(?<=.)[/…]/)[0]!).filter((k) => KEY.test(k));
}

describe('docs links', () => {
  test('there is something to check', () => {
    expect(markdown.length).toBeGreaterThan(20);
    expect(pages.length).toBeGreaterThan(5);
    expect(userDocs.flatMap((f) => namedKeys(read(f))).length).toBeGreaterThan(30);
  });

  test.each(markdown)('%s has no dead link or image', (file) => {
    expect(brokenInMarkdown(file)).toEqual([]);
  });

  test.each(pages)('%s links only to pages that exist', (file) => {
    expect(brokenOnPage(file)).toEqual([]);
  });

  test.each(userDocs)('%s names only keys the app has', (file) => {
    const missing = namedKeys(read(file)).filter((k) => !known.has(k));
    expect(missing.map((k) => `${relative(ROOT, join(ROOT, file))}: ${k}`)).toEqual([]);
  });
});
