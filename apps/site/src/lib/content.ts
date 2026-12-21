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
    releases.push({ version, date: m[2] ?? '', id, html: renderMarkdown(body, `${id}-`) });
  }
  return releases;
}

export function loadChangelog(root: string, workingName: string, productName: string): Release[] {
  return parseChangelog(rename(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), workingName, productName));
}

/**
 * The first of `candidates` that exists in `<root>/legal/`, matched case-insensitively, rendered to
 * HTML; null when the folder or every file is missing. The document's own top-level heading is
 * dropped, since the page shows the title.
 */
export function loadLegal(root: string, candidates: readonly string[], workingName: string, productName: string): string | null {
  const dir = join(root, 'legal');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir);
  for (const want of candidates) {
    const hit = files.find((f) => f.toLowerCase() === want.toLowerCase());
    if (!hit) continue;
    const md = rename(readFileSync(join(dir, hit), 'utf8'), workingName, productName).replace(/^\s*# .*\n/, '');
    return renderMarkdown(md);
  }
  return null;
}
