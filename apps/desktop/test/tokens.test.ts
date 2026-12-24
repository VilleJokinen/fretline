/**
 * Components and views take their colours from src/theme/theme.ts, write nothing smaller than 12 px, and use no colour
 * name that doesn't exist (docs/38-design.md).
 */
import { expect, test } from 'bun:test';
import { Glob } from 'bun';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { THEMES } from '../src/theme/theme.ts';

const SRC = join(import.meta.dir, '../src');
const FILES = [...new Glob('**/*.{svelte,css}').scanSync(SRC), ...new Glob('{components,views,ui}/**/*.ts').scanSync(SRC)]
  .map((f) => f.replaceAll('\\', '/'))
  .sort();

/** The file with its comments blanked out, line breaks kept. */
const code = (file: string) =>
  readFileSync(join(SRC, file), 'utf8')
    .replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
    .replace(/(^|\s)\/\/.*$/gm, (c) => c.replace(/[^\n]/g, ' '));
const SOURCES = FILES.map((file) => ({ file, text: code(file) }));

function found(pattern: RegExp, wrong: (m: RegExpMatchArray) => boolean = () => true): string[] {
  return SOURCES.flatMap(({ file, text }) =>
    [...text.matchAll(pattern)].filter(wrong).map((m) => `${file}:${text.slice(0, m.index).split('\n').length} ${m[0].trim()}`),
  );
}

test('there is something to check', () => {
  expect(FILES).toContain('app.css');
  expect(FILES).toContain('App.svelte');
  expect(FILES).toContain('views/highwayGl.ts');
  expect(FILES.length).toBeGreaterThan(60);
});

test('no raw colours', () => {
  const hex = /(?<![\w&/-])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b(?![\w-])/gi;
  const functions = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.]/gi;
  const names = 'white|black|gray|grey|silver|red|green|blue|orange|yellow|purple|pink|brown|navy|teal|gold';
  const named = new RegExp(
    `(?:color|background|fill|stroke|border|outline|shadow|fillStyle|strokeStyle)[\\w-]*\\s*[:=][^;{}\\n]*?(?<![\\w.-])(?:${names})(?![\\w-])`,
    'g',
  );
  expect([...found(hex), ...found(functions), ...found(named)]).toEqual([]);
});

test('no text under 12 px', () => {
  const small = (m: RegExpMatchArray) => Number(m[1]) < 12;
  expect([...found(/font(?:-size)?:[^;\n]*?\b([\d.]+)px/g, small), ...found(/\.font = [^;\n]*?\b([\d.]+)px/g, small)]).toEqual([]);
});

test('no undefined names', () => {
  const defined = new Set(Object.keys(THEMES.dark).map((k) => `--${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`));
  for (const { text } of SOURCES)
    for (const m of text.matchAll(/(?:^|[\s;{"])(?:style:)?(--[a-z][\w-]*)\s*[:=]|setProperty\(\s*['"`](--[\w-]+)/gm))
      defined.add((m[1] ?? m[2])!);
  expect(found(/(?:var\(\s*|['"])(--[a-z][\w-]*)/g, (m) => !defined.has(m[1]!))).toEqual([]);
});
