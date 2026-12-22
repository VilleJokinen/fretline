import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'svelte/compiler';
import ts from 'typescript';
import { PRODUCT_NAME, WORKING_NAME } from '../../../product-name.ts';
import { SHIPPED_FILES } from '../scripts/rename.ts';

/**
 * The display name is set once, in product-name.ts. This fails when shipped source has it (or the working
 * name) typed into a text. Fix: import PRODUCT_NAME, or `{PRODUCT_NAME}` from paths.rs in Rust.
 * Comments may use the name. Lower-case `fretline` is always an identifier and isn't looked for.
 */
const ROOT = join(import.meta.dir, '../../..');

/** What ships: the app, its installers and package, the MCP server, the sync server, the site, the notices, the plugin. */
const SOURCES = [
  'apps/desktop/index.html',
  'apps/desktop/msix',
  'apps/desktop/public',
  'apps/desktop/scripts/package-msix.ts',
  'apps/desktop/scripts/updater-manifest.ts',
  'apps/desktop/src',
  'apps/desktop/src-tauri/Info.plist',
  'apps/desktop/src-tauri/build.rs',
  'apps/desktop/src-tauri/src',
  'apps/desktop/src-tauri/tauri.conf.json',
  'apps/site/src',
  'apps/sync/src',
  'licenses',
  'packages/mcp-server/scripts',
  'packages/mcp-server/src',
  'packages/song-core/src',
  'plugin/build.ts',
  'plugin/template',
];

/** Names that look like the display name but identify something that exists already. They survive a rename (docs/37). */
const ALLOWED: { file: string; text: string; why: string }[] = [
  {
    file: 'apps/desktop/src-tauri/src/account.rs',
    text: 'Fretline account',
    why: 'Credential Manager service: another name signs everybody out',
  },
  {
    file: 'apps/desktop/msix/AppxManifest.xml',
    text: '<Application Id="Fretline"',
    why: 'part of the package’s app id (Start pins, taskbar)',
  },
  { file: 'apps/desktop/scripts/package-msix.ts', text: 'Fretline.SideloadTest', why: 'identity of the local test package' },
  { file: 'apps/desktop/scripts/package-msix.ts', text: 'CN=Fretline Sideload Test', why: 'subject of the local test certificate' },
  { file: 'apps/desktop/scripts/package-msix.ts', text: 'Fretline sideload test', why: 'publisher of the local test package' },
  { file: 'apps/desktop/scripts/package-msix.ts', text: 'Fretline MSIX sideload test', why: 'name of the local test certificate' },
];

/** The string literals and template parts of TypeScript or JavaScript source. */
function tsTexts(source: string): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n) || ts.isRegularExpressionLiteral(n))
      out.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile('x.ts', source, ts.ScriptTarget.Latest));
  return out;
}

/** The strings in a component's scripts, and the text, attributes and strings of its markup. */
function svelteTexts(source: string): string[] {
  const ast = parse(source, { modern: true });
  const out: string[] = [];
  for (const s of [ast.instance, ast.module]) {
    const c = s?.content as unknown as { start: number; end: number } | undefined;
    if (c) out.push(...tsTexts(source.slice(c.start, c.end)));
  }
  const visit = (n: unknown): void => {
    if (Array.isArray(n)) return n.forEach(visit);
    if (!n || typeof n !== 'object') return;
    const node = n as { type?: string; data?: string; value?: unknown };
    if (node.type === 'Text') out.push(node.data!);
    else if (node.type === 'Literal') out.push(String(node.value));
    else if (node.type === 'TemplateElement') out.push((node.value as { raw: string }).raw);
    else for (const [k, v] of Object.entries(n)) if (!/^(parent|loc|metadata|leadingComments|trailingComments)$/.test(k)) visit(v);
  };
  visit(ast.fragment);
  return out;
}

/** The string literals of Rust source, up to its test module. */
function rustTexts(source: string): string[] {
  const code = source.split(/^#\[cfg\(test\)\]\r?\nmod /m)[0]!;
  const tokens = code.match(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|r(#*)"[\s\S]*?"\1|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\.)'/g) ?? [];
  return tokens.filter((t) => !t.startsWith('/') && !t.startsWith("'"));
}

/** Anything else is text all the way, except comments. One entry per line. */
const plainTexts = (source: string) =>
  source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n');

function texts(file: string, source: string): string[] {
  if (/\.(ts|js)$/.test(file)) return tsTexts(source);
  if (file.endsWith('.svelte')) return svelteTexts(source);
  if (file.endsWith('.rs')) return rustTexts(source);
  return plainTexts(source);
}

const names = [...new Set([PRODUCT_NAME, WORKING_NAME])];
const NAME = new RegExp(`(?<![A-Za-z0-9])(${names.join('|')})(?![A-Za-z0-9])`);
const hits = (file: string, source: string) => texts(file, source).filter((t) => NAME.test(t));

describe('the product name is typed in only one place', () => {
  const files = Bun.spawnSync(['git', 'ls-files', '-z', ...SOURCES], { cwd: ROOT })
    .stdout.toString()
    .split('\0')
    .filter((f) => /\.(ts|js|svelte|rs|astro|css|md|html|json|webmanifest|xml|plist)$/.test(f))
    .filter((f) => !f.endsWith('.test.ts') && !/^licenses\/.*\.(md|json)$/.test(f));
  const found = files.flatMap((file) => hits(file, readFileSync(join(ROOT, file), 'utf8')).map((text) => ({ file, text: text.trim() })));

  test('no shipped text has it hardcoded', () => {
    expect(files.length).toBeGreaterThan(200);
    // SHIPPED_FILES can't import it: product-name.test.ts compares them with product-name.ts.
    const bad = found.filter(
      (h) => !SHIPPED_FILES.includes(h.file) && !ALLOWED.some((a) => a.file === h.file && h.text.replace(/^"|"$/g, '').includes(a.text)),
    );
    expect(bad).toEqual([]);
  });

  test('every exception is still needed', () => {
    const unused = ALLOWED.filter((a) => !found.some((h) => h.file === a.file && h.text.includes(a.text)));
    expect(unused).toEqual([]);
  });

  test('finds a typed name in every kind of file, and skips comments', () => {
    const n = PRODUCT_NAME;
    expect(hits('a.ts', `// ${n}\nconst a = 'Open ${n}.'; const b = \`\${a} in ${n}\`; /* ${n} */`)).toHaveLength(2);
    expect(
      hits(
        'a.svelte',
        `<script lang="ts">\n  // ${n}\n  const a = '${n}';\n</script>\n<!-- ${n} -->\n<p title="${n}">Welcome to ${n}{a ? '${n}' : \`\${a} ${n}\`}</p>`,
      ),
    ).toHaveLength(5);
    expect(
      hits(
        'a.rs',
        `/// ${n}\nfn a() { let u = "https://x"; let s = "not a ${n} song"; } // ${n}\n#[cfg(test)]\nmod tests { const T: &str = "${n}"; }`,
      ),
    ).toHaveLength(1);
    expect(hits('a.html', `<!-- ${n} --><title>${n}</title>`)).toHaveLength(1);
    expect(hits('a.ts', "const a = ['.fretline', 'fretline.song', 'fretline://library', 'FRETLINE_HOME'];")).toEqual([]);
  });
});
