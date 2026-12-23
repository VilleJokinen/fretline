import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { docsOnly } from './scope.mjs';

const ROOT = join(import.meta.dir, '..');
const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true, maxRetries: 5 })));

test('docs, legal text and the changelog skip the heavy steps', () => {
  expect(docsOnly(['docs/11-testing.md', 'docs/help/exporting-songs.md', 'docs/img/x.png', 'docs/adr/0001-x.md'])).toBe(true);
  expect(docsOnly(['legal/privacy.md', 'CHANGELOG.md', 'README.md', 'apps/sync/README.md'])).toBe(true);
});

test('one other file, or nothing known, runs everything', () => {
  for (const f of [
    'docs/03-song-format.md',
    'docs/13-authoring-guide.md',
    'docs/tool.ts',
    'apps/desktop/src/app.svelte.ts',
    'apps/desktop/README.md',
    'packages/fixtures/valid/x.json',
    '.github/workflows/ci.yml',
    'ci/scope.mjs',
    'package.json',
    'LICENSE',
  ])
    expect([f, docsOnly(['docs/11-testing.md', f])]).toEqual([f, false]);
  expect(docsOnly([])).toBe(false);
});

test('no doc that code imports is on the list', () => {
  const r = Bun.spawnSync(['git', 'grep', '-hoE', "from '[./]+/(docs|legal)/[^']+'", '--', 'apps', 'packages', 'plugin'], { cwd: ROOT });
  const imported = [...r.stdout.toString().matchAll(/((?:docs|legal)\/[^']+)'/g)].map((m) => m[1]!);
  expect(imported.length).toBeGreaterThan(0);
  for (const f of imported) expect([f, docsOnly([f])]).toEqual([f, false]);
});

/** Run the script on a merge commit whose second parent moves or adds `files`. */
function scope(
  change: (write: (f: string, text?: string) => void, git: (...a: string[]) => void) => void,
  event = 'pull_request',
  merge = true,
) {
  const dir = mkdtempSync(join(tmpdir(), 'ci-scope-'));
  temp.push(dir);
  const git = (...a: string[]) => {
    const r = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], {
      cwd: dir,
    });
    if (r.exitCode) throw new Error(r.stderr.toString());
  };
  const write = (f: string, text = 'new\n') => {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  };
  git('init', '-q', '-b', 'main');
  write('src/a.md', 'same text\n');
  git('add', '.');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'pr');
  change(write, git);
  git('add', '-A');
  git('commit', '-qm', 'pr');
  if (merge) {
    git('checkout', '-q', 'main');
    // The base moved on: its own changes are not the pull request's.
    write('later.ts');
    git('add', '.');
    git('commit', '-qm', 'later');
    git('merge', '-q', '--no-ff', '--no-edit', 'pr');
  }
  const out = join(dir, 'output');
  const r = Bun.spawnSync(['node', join(import.meta.dir, 'scope.mjs')], {
    cwd: dir,
    env: { ...process.env, GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: out },
  });
  expect(r.exitCode).toBe(0);
  return readFileSync(out, 'utf8').trim();
}

test('the script looks at what the pull request changes, and only then', () => {
  const docs = (write: (f: string) => void) => write('docs/a b – ä.md');
  expect(scope(docs)).toBe('docs_only=true');
  expect(scope(docs, 'push')).toBe('docs_only=false');
  expect(scope(docs, 'pull_request', false)).toBe('docs_only=false');
  expect(scope((write) => (write('docs/a.md'), write('src/b.ts')))).toBe('docs_only=false');
  // A file moved into docs is gone from where it was.
  expect(scope((write, git) => (write('docs/a.md'), git('mv', 'src/a.md', 'docs/b.md')))).toBe('docs_only=false');
}, 30_000);
