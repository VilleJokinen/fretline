// The R2 copy of a release (.github/scripts/r2-mirror.sh) puts every file where the app looks for it
// once downloads.json names an own host. The script runs against stand-ins for `gh` and `aws` that
// copy between folders; nothing leaves the computer.

import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PRODUCT_NAME } from '../../../product-name.ts';
import { assetUrls, latestJsonUrls } from '../scripts/downloads.ts';
import { buildManifest, findInstallers } from '../scripts/updater-manifest.ts';

const root = join(import.meta.dir, '../../..');
const own = { primary: 'https://dl.example.com', github: 'owner/repo' };
const soundfonts = readFileSync(join(root, 'apps/desktop/src-tauri/src/soundfonts.rs'), 'utf8');
const constant = (name: string) => soundfonts.match(new RegExp(`const ${name}: &str = "([^"]+)"`))![1]!;

// Windows' own System32\bash.exe starts WSL, which may not be there.
const bash = Bun.which('bash');
const usable = !!bash && !/system32/i.test(bash);

const GH = `#!/usr/bin/env bash
# gh release download <tag> --repo r --dir d [--pattern p]...
tag="$3"; shift 3; patterns=()
while [ $# -gt 0 ]; do
  case "$1" in --dir) dir="$2" ;; --pattern) patterns+=("$2") ;; esac
  shift 2
done
[ \${#patterns[@]} -gt 0 ] || patterns=('*')
for p in "\${patterns[@]}"; do for f in assets/"$tag"/$p; do cp "$f" "$dir/"; done; done
`;
const AWS = `#!/usr/bin/env bash
# aws s3 cp <source> s3://bucket/<key> [--recursive] ...
source="$3"; key="bucket/\${4#s3://test-bucket/}"
if [[ " $* " == *" --recursive "* ]]; then mkdir -p "$key"; cp "$source"/* "$key"; else mkdir -p "$(dirname "$key")"; cp "$source" "$key"; fi
`;

let dir: string;
const setup = `${PRODUCT_NAME}_9.0.0_x64-setup.exe`;
const msi = `${PRODUCT_NAME}_9.0.0_x64_en-US.msi`;
const server = ['SHA256SUMS', 'fretline.mcpb', 'fretline-mcp-windows-x86_64.exe.gz'];

function mirror(tag: string, what: string): void {
  const run = Bun.spawnSync([bash!, '-c', 'chmod +x bin/*; PATH="$PWD/bin:$PATH" bash r2-mirror.sh "$0" "$1"', tag, what], {
    cwd: dir,
    env: {
      ...process.env,
      R2_ACCOUNT_ID: 'stand-in',
      R2_ACCESS_KEY_ID: 'stand-in',
      R2_SECRET_ACCESS_KEY: 'stand-in',
      R2_BUCKET: 'test-bucket',
      GITHUB_REPOSITORY: own.github,
    },
  });
  expect(run.stderr.toString()).toBe('');
  expect(run.exitCode).toBe(0);
}

/** The file the own host would serve at `url`. */
const served = (url: string) => join(dir, 'bucket', ...new URL(url).pathname.split('/').map(decodeURIComponent));

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fretline-r2-'));
  await mkdir(join(dir, 'bin'));
  await copyFile(join(root, '.github/scripts/r2-mirror.sh'), join(dir, 'r2-mirror.sh'));
  for (const [name, text] of [
    ['gh', GH],
    ['aws', AWS],
  ] as const) {
    await writeFile(join(dir, 'bin', name), text);
    await chmod(join(dir, 'bin', name), 0o755);
  }
  const app = join(dir, 'assets/v9.0.0');
  const pack = join(dir, 'assets', constant('PACK_TAG'));
  await mkdir(app, { recursive: true });
  await mkdir(pack, { recursive: true });
  for (const f of [setup, msi, ...server]) await writeFile(join(app, f), f);
  const signature = Buffer.from('trusted comment: timestamp:1\tfile:x\tversion:9.0.0\n').toString('base64');
  for (const f of [setup, msi]) await writeFile(join(app, `${f}.sig`), signature);
  await writeFile(join(pack, constant('PACK_FILE')), 'sounds');
  const manifest = buildManifest('9.0.0', await findInstallers(app, '9.0.0'), undefined, new Date(), own);
  await writeFile(join(app, 'latest.json'), JSON.stringify(manifest));
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

test.skipIf(!usable)('every address the app builds is a file the R2 copy made', async () => {
  mirror('v9.0.0', 'files');
  // latest.json at the root only once the release is published: never ahead of its installers.
  expect(existsSync(served(latestJsonUrls(own)[0]!))).toBe(false);
  mirror('v9.0.0', 'latest');
  mirror(constant('PACK_TAG'), 'files');

  const manifest = JSON.parse(await readFile(served(latestJsonUrls(own)[0]!), 'utf8')) as {
    platforms: Record<string, { url: string }>;
  };
  for (const { url } of Object.values(manifest.platforms)) {
    expect(url.startsWith(`${own.primary}/releases/v9.0.0/`)).toBe(true);
    expect(existsSync(served(url))).toBe(true);
  }
  for (const f of server) expect(existsSync(served(assetUrls('v9.0.0', f, own)[0]!))).toBe(true);
  expect(existsSync(served(assetUrls(constant('PACK_TAG'), constant('PACK_FILE'), own)[0]!))).toBe(true);
  expect(existsSync(join(dir, 'bucket/latest/windows-x64-setup.exe'))).toBe(true);
});
