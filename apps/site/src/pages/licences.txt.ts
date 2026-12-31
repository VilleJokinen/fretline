/** The licences of what the pages themselves carry: the typeface and the icons (docs/25-licensing.md). */
import type { APIRoute } from 'astro';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/repo.ts';

const read = (file: string) => readFileSync(join(REPO_ROOT, 'apps/desktop/src', file), 'utf8').trim();

export const GET: APIRoute = () =>
  new Response(
    `Schibsted Grotesk, the typeface\n\n${read('theme/fonts/OFL.txt')}\n\n\nPhosphor Icons\n\n${read('ui/icons/LICENSE.txt')}\n`,
    { headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
  );
