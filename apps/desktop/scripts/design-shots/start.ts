/** The browser version of the branch you are on, built and served, and a browser to look at it with. */
import type { Browser } from 'playwright';
import { build, preview } from 'vite';
import { join } from 'node:path';
import { launch } from './browser.ts';
import { onEnd } from './cleanup.ts';

const DESKTOP = join(import.meta.dirname, '../..');

/** Everything is written into the folder `temp` and stopped by `cleanUp`. */
export async function start(temp: string): Promise<{ url: string; browser: Browser }> {
  const outDir = join(temp, 'app');
  const configFile = join(DESKTOP, 'vite.config.ts');
  // The build must not know a real sync server.
  delete process.env.VITE_SYNC_SERVER;
  process.chdir(DESKTOP);
  await build({ configFile, logLevel: 'error', build: { outDir, emptyOutDir: true } });
  const server = await preview({ configFile, logLevel: 'error', build: { outDir }, preview: { port: 4390 } });
  onEnd(() => server.close());
  // Playwright's own folders go inside ours, so they are removed too, also when the browser doesn't start.
  const tmp = process.env.TMPDIR;
  process.env.TMPDIR = temp;
  let browser: Browser;
  try {
    browser = await launch();
  } finally {
    if (tmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = tmp;
  }
  onEnd(() => browser.close());
  return { url: server.resolvedUrls!.local[0]!, browser };
}
