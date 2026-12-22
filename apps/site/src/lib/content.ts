/**
 * Build-time content from the repository: CHANGELOG.md and the legal/ folder. Runs only during
 * `astro build` / `astro dev`, never in the browser.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Marked } from 'marked';

/** The repository root: the nearest folder above `from` that holds CHANGELOG.md and a package.json with workspaces. */
export function findRepoRoot(from: string = process.cwd()): string {
  let dir = resolve(from);
  for (;;) {
    const pkg = join(dir, 'package.json');
    if (existsSync(join(dir, 'CHANGELOG.md')) && existsSync(pkg) && readFileSync(pkg, 'utf8').includes('"workspaces"')) return dir;
    const up = dirname(dir);
    if (up === dir) throw new Error(`No repository root above ${from}`);
    dir = up;
  }
}

/** Swaps the app's working name for the product name, whole words only. */
export function rename(text: string, from: string, to: string): string {
  if (!from || from === to) return text;
  return text.replace(new RegExp(`\\b${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), to);
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z]+;/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Markdown to HTML. Input is the repository's own files, so it is trusted. Headings get ids for
 * links, prefixed with `idPrefix` so several rendered pieces on one page don't collide.
 */
export function renderMarkdown(md: string, idPrefix = ''): string {
  const seen = new Map<string, number>();
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        const base = slugify(text) || 'section';
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        const id = idPrefix + (n === 0 ? base : `${base}-${n}`);
        return `<h${depth} id="${id}">${text}</h${depth}>\n`;
      },
    },
  });
  return marked.parse(md, { async: false });
}

export interface Release {
  /** "0.13.0" */
  version: string;
  /** "2026-12-19", or '' when the heading has no date. */
  date: string;
  /** Anchor id, e.g. "v0-13-0". */
  id: string;
  /** Rendered HTML of everything under the heading. */
  html: string;
  /** Rendered HTML of the text before the first `###` group (the release's one-line summary); may be ''. */
  lead: string;
  /** Rendered HTML of the `###` groups (Added, Changed, Fixed…); may be ''. */
  rest: string;
  /** Number of list items in `rest`. */
  items: number;
}

/**
 * Splits a Keep a Changelog file into released versions, newest first as written. The Unreleased
 * section and the link-reference footer are left out.
 */
export function parseChangelog(md: string): Release[] {
  const releases: Release[] = [];
  const parts = md.split(/^## /m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf('\n');
    const heading = (nl === -1 ? part : part.slice(0, nl)).trim();
    const m = /^\[?([0-9][^\]\s]*)\]?(?:\s*-\s*(\d{4}-\d{2}-\d{2}))?/.exec(heading);
    if (!m) continue; // [Unreleased] and anything else that is not a version
    const version = m[1]!;
    const id = `v${version.replace(/[^0-9a-z]+/gi, '-')}`;
    // Drop link-reference definitions ("[0.13.0]: https://…") that close the file.
    const body = (nl === -1 ? '' : part.slice(nl + 1)).replace(/^\[[^\]]+\]:\s*\S+.*$/gm, '').trim();
    const split = body.search(/^### /m);
    const lead = split === -1 ? body : body.slice(0, split).trim();
    const rest = split === -1 ? '' : body.slice(split);
    const restHtml = rest ? renderMarkdown(rest, `${id}-`) : '';
    releases.push({
      version,
      date: m[2] ?? '',
      id,
      html: renderMarkdown(body, `${id}-`),
      lead: lead ? renderMarkdown(lead, `${id}-`) : '',
      rest: restHtml,
      items: (restHtml.match(/<li>/g) ?? []).length,
    });
  }
  return releases;
}

export function loadChangelog(root: string, workingName: string, productName: string): Release[] {
  return parseChangelog(rename(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), workingName, productName));
}

export interface LegalOptions {
  /** The app's working name and the product name that replaces it (whole words). */
  workingName: string;
  productName: string;
  /** `{{KEY}}` placeholders to fill. Others stay as they are, so unfinished drafts show it. */
  values?: Record<string, string>;
  /** Relative links to rewrite, e.g. `eula.md` → `/legal/eula/`. */
  links?: Record<string, string>;
}

/** Fills `{{KEY}}` placeholders that have a value. */
export function fillPlaceholders(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{([A-Z0-9_]+)\}\}/g, (m, key: string) => values[key] ?? m);
}

/**
 * The first of `candidates` that exists in `<root>/legal/`, matched case-insensitively, rendered to
 * HTML; null when the folder or every file is missing. The document's first top-level heading is
 * dropped wherever it is (a draft banner may come before it), since the page shows the title.
 */
export function loadLegal(root: string, candidates: readonly string[], opts: LegalOptions): string | null {
  const dir = join(root, 'legal');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir);
  for (const want of candidates) {
    const hit = files.find((f) => f.toLowerCase() === want.toLowerCase());
    if (!hit) continue;
    let md = readFileSync(join(dir, hit), 'utf8').replace(/^# .*(\r?\n|$)/m, '');
    md = rename(fillPlaceholders(md, opts.values ?? {}), opts.workingName, opts.productName);
    for (const [from, to] of Object.entries(opts.links ?? {})) {
      md = md.replace(
        new RegExp(`\\]\\(${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(#[^)]*)?\\)`, 'g'),
        (_m, hash?: string) => `](${to}${hash ?? ''})`,
      );
    }
    return renderMarkdown(md);
  }
  return null;
}

export interface Post {
  slug: string;
  title: string;
  /** "2026-12-22", or '' for an undated draft. */
  date: string;
  description: string;
  draft: boolean;
  html: string;
}

/** Splits `---`-fenced `key: value` front matter (one line per key, optional quotes) from the body. */
export function parseFrontMatter(md: string): { data: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(md);
  if (!m) return { data: {}, body: md };
  const data: Record<string, string> = {};
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv) data[kv[1]!] = kv[2]!.replace(/^(['"])(.*)\1$/, '$2');
  }
  return { data, body: md.slice(m[0].length) };
}

/**
 * Blog posts from `<dir>/*.md`, newest first. `{{KEY}}` placeholders are filled from `values` (title and
 * description too). Drafts are left out unless `includeDrafts`.
 */
export function loadPosts(dir: string, values: Record<string, string>, includeDrafts: boolean): Post[] {
  if (!existsSync(dir)) return [];
  const posts: Post[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.md'))) {
    const { data, body } = parseFrontMatter(fillPlaceholders(readFileSync(join(dir, file), 'utf8'), values));
    const draft = data.draft === 'true';
    if (draft && !includeDrafts) continue;
    const slug = file.slice(0, -'.md'.length);
    if (!data.title) throw new Error(`blog post ${file} has no title`);
    posts.push({
      slug,
      title: data.title,
      date: data.date ?? '',
      description: data.description ?? '',
      draft,
      html: renderMarkdown(body.replace(/^# .*(\r?\n|$)/m, '')),
    });
  }
  return posts.sort((a, b) => (b.date || '9999').localeCompare(a.date || '9999'));
}
