#!/usr/bin/env bun
// Song-quality eval, experiment: a second model critiques each finished song and the writer revises
// it in its own session. Works on a copy of an existing label, so each revised song is paired with
// the original it started from:
//
//   bun packages/mcp-server/eval/critic.ts --from iter2 --label critic [--cases a,b] [--models sonnet,opus] [--critic opus] [--jobs 4]
//   bun packages/mcp-server/eval/judge.ts critic && bun packages/mcp-server/eval/score.ts iter2 critic
//
// The writer is resumed with --fork-session from the source run's directory (where its session
// lives), with the MCP server pointed at the copied library.

import { reviewSong } from '../src/review.ts';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Case } from './run.ts';
import { latestSong, renderSong } from './render.ts';

const here = dirname(new URL(import.meta.url).pathname);
const server = resolve(here, '../src/index.ts');
const cases: Case[] = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8'));
const { values } = parseArgs({
  options: {
    from: { type: 'string' },
    label: { type: 'string', default: 'critic' },
    cases: { type: 'string' },
    models: { type: 'string' },
    critic: { type: 'string', default: 'opus' },
    jobs: { type: 'string', default: '4' },
    budget: { type: 'string', default: '3' },
  },
});
if (!values.from) throw new Error('--from <label> is required');

const CRITIC = `You are a record producer and arranger working with a guitarist who writes practice songs. They were asked:

<request>
{PROMPT}
</request>

Their finished song is below twice: as compact tab (d<N> = 1/N note, "." dotted, t3:2 triplet, r rest, [string/fret+techniques] with string 1 highest, (drums), {chord}, xN repeats; patterns are reusable bars) and as rhythm grids per bar with the guitar's top line and bass notes named.

Listen to it in your head, then give the writer the three changes that would most improve it **as music**: the hook or melody (is there a line worth humming, does it develop), the groove (do drums, bass and guitar feel like one band in this style), and the shape (does it build, contrast and land). Be a producer, not a checklist: don't ask for crashes, fills or variations for their own sake, don't ask to fix something that already works, and don't widen the brief (keep length, tempo, key, tuning, instruments and difficulty as requested). If the song gets something wrong against the request, that comes first.

For each change: where (section and bar), what is wrong musically, and what to write instead, concretely (notes, rhythm, which instrument). Keep each change to 2–4 sentences. If the song is already strong, say so and give fewer changes. Reply with only the changes, numbered.

<tab>
{TAB}
</tab>

<grids>
{GRIDS}
</grids>`;

const REVISE = `Review of the song you just saved (id {ID}):

{CRITIQUE}

Apply the ones you agree make the music better; you may decline any, briefly saying why. Keep everything else as it is and keep the request's length, tempo, key and tuning. Read the song with get_song, save with patch_song, upsert_section or update_song (baseRevision from get_song), and fix any validation errors. Then summarize what you changed in one sentence.`;

async function claude(args: string[], cwd: string) {
  const proc = Bun.spawn(['claude', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  await proc.exited;
  return { out, err, code: proc.exitCode };
}

const srcRoot = join(here, 'out', values.from);
const outRoot = join(here, 'out', values.label!);
const wantCases = values.cases?.split(',');
const wantModels = values.models?.split(',');
const dirs = readdirSync(srcRoot)
  .filter((d) => existsSync(join(srcRoot, d, 'run.json')))
  .filter((d) => {
    const run = JSON.parse(readFileSync(join(srcRoot, d, 'run.json'), 'utf8'));
    return (!wantCases || wantCases.includes(run.case)) && (!wantModels || wantModels.includes(run.model));
  });

async function one(d: string) {
  const src = join(srcRoot, d);
  const dir = join(outRoot, d);
  await rm(dir, { recursive: true, force: true });
  await cp(src, dir, { recursive: true });
  await rm(join(dir, 'judge.json'), { force: true });
  const run = JSON.parse(await readFile(join(dir, 'run.json'), 'utf8'));
  const c = cases.find((x) => x.id === run.case)!;
  const lib = join(dir, 'home', 'library');
  const song = latestSong(join(dir, 'home'));
  if (!song) return;
  const id = readdirSync(lib).find(
    (x) =>
      existsSync(join(lib, x, 'song.json')) &&
      JSON.parse(readFileSync(join(lib, x, 'song.json'), 'utf8')).meta?.updatedAt === song.meta.updatedAt,
  )!;
  const sessionLine = readFileSync(join(src, 'transcript.jsonl'), 'utf8')
    .split('\n')
    .find((l) => l.includes('"type":"result"'));
  const sessionId = sessionLine ? JSON.parse(sessionLine).session_id : null;
  if (!sessionId) throw new Error(`${d}: no session id in the source transcript`);

  // 1. Critique.
  const review = reviewSong(song).text;
  const grids = review.slice(0, review.indexOf('\n## Flags'));
  const prompt = CRITIC.replace('{PROMPT}', c.prompt).replace('{TAB}', renderSong(song)).replace('{GRIDS}', grids);
  // --critic self: no second model; the writer gets the producer brief and critiques its own song.
  let critique: { result: string; total_cost_usd?: number };
  if (values.critic === 'self') {
    critique = {
      result:
        'First take this producer brief and critique your own song as they would (write the numbered changes), then apply them.\n\n' +
        prompt.replace('Reply with only the changes, numbered.', ''),
      total_cost_usd: 0,
    };
  } else {
    const cr = await claude(
      ['-p', prompt, '--model', values.critic!, '--tools', '', '--setting-sources', '', '--output-format', 'json'],
      dir,
    );
    critique = JSON.parse(cr.out);
  }
  await writeFile(
    join(dir, 'critique.json'),
    JSON.stringify({ model: values.critic, cost: critique.total_cost_usd, text: critique.result }, null, 2),
  );

  // 2. Revise, in the writer's own session (forked), against the copied library.
  const mcp = { mcpServers: { fretline: { command: 'bun', args: [server], env: { FRETLINE_HOME: join(dir, 'home') } } } };
  await writeFile(join(dir, 'mcp.json'), JSON.stringify(mcp));
  const rv = await claude(
    [
      '-p',
      REVISE.replace('{ID}', id).replace('{CRITIQUE}', critique.result),
      '--resume',
      sessionId,
      '--fork-session',
      '--model',
      run.model,
      '--mcp-config',
      join(dir, 'mcp.json'),
      '--strict-mcp-config',
      '--tools',
      '',
      '--allowedTools',
      'mcp__fretline__*',
      '--setting-sources',
      '',
      '--max-budget-usd',
      values.budget!,
      '--output-format',
      'stream-json',
      '--verbose',
    ],
    src,
  );
  await writeFile(join(dir, 'transcript-revise.jsonl'), rv.out);
  console.log(`${d}: critique $${critique.total_cost_usd?.toFixed(2)}, revise exit ${rv.code}`);
}

const queue = [...dirs];
await Promise.all(
  Array.from({ length: Math.min(Number(values.jobs), queue.length) }, async () => {
    for (let d = queue.shift(); d; d = queue.shift()) await one(d).catch((e) => console.error(`${d}: ${e}`));
  }),
);
