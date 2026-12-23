// Which CI jobs a pull request needs (.github/workflows/ci.yml, job `changes`; docs/12-dev-setup.md#ci).
// Prints docs_only=true when every changed file is on the list below. `ts` runs either way: it holds the
// tests that read docs, legal text and the changelog. Everything else, and any doubt, means all jobs.

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import process from 'node:process';

/** Docs built into the MCP server, and so into the installers. */
const SHIPPED = ['docs/03-song-format.md', 'docs/13-authoring-guide.md'];

/** Files that no Rust, installer, e2e or perf step reads. */
const TEXT = [
  /^(docs|legal)\/.+\.(md|png)$/,
  /^(CHANGELOG|CONTRIBUTING|README)\.md$/,
  /^apps\/sync\/README\.md$/,
  /^\.github\/(ISSUE_TEMPLATE\/.+|PULL_REQUEST_TEMPLATE)\.md$/,
];

/** @param {string[]} files paths from the root of the repository */
export function docsOnly(files) {
  return files.length > 0 && files.every((f) => !SHIPPED.includes(f) && TEXT.some((t) => t.test(f)));
}

/**
 * The files a pull request changes. GitHub checks out a merge of it into its base, so the first
 * parent is the base. A renamed file counts as both names.
 */
function changed() {
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', args, { encoding: 'utf8' });
  git('rev-parse', '--verify', '--quiet', 'HEAD^2'); // throws when HEAD is not a merge
  return git('diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD').split('\0').filter(Boolean);
}

if (process.argv[1]?.endsWith('scope.mjs')) {
  let only = false;
  try {
    if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
      const files = changed();
      only = docsOnly(files);
      process.stdout.write(files.join('\n') + '\n');
    }
  } catch (e) {
    process.stdout.write(`${e}\n`);
  }
  process.stdout.write(only ? 'Only docs: the heavy steps are skipped.\n' : 'Everything runs.\n');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `docs_only=${only}\n`);
}
