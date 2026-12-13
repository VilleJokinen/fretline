#!/usr/bin/env bun
// Song-quality eval, step 1: run headless Claude Code against this working tree's MCP server, once per
// case and model, and keep each run's transcript and library. Costs real API money (about $0.2 per
// Sonnet run, more for Opus); see eval/README.md.
//
//   bun packages/mcp-server/eval/run.ts --label baseline [--models sonnet,opus] [--cases a,b] [--runs 1] [--jobs 4] [--via-prompt]
//
// --via-prompt: cases with promptArgs send the add_part prompt's text (what the user gets by picking
// the prompt in their client) instead of the plain request.

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Library } from '../src/library.ts';
import { addPartText } from '../src/prompts.ts';
import { seedSong } from './seed.ts';

const here = import.meta.dir;
const server = resolve(here, '../src/index.ts');

export interface Case {
  id: string;
  prompt: string;
  seed?: string;
  /** Track ids removed from the seed before the run (add_part cases). */
  drop?: string[];
  /** add_part prompt arguments, for --via-prompt. */
  promptArgs?: { part: string; style?: string; bars?: string };
  expect: Record<string, unknown>;
}

const { values } = parseArgs({
  options: {
    label: { type: 'string', default: 'run' },
    models: { type: 'string', default: 'sonnet' },
    cases: { type: 'string' },
    runs: { type: 'string', default: '1' },
    jobs: { type: 'string', default: '4' },
    budget: { type: 'string', default: '3' },
    'via-prompt': { type: 'boolean', default: false },
  },
});

const cases: Case[] = JSON.parse(await readFile(join(here, 'cases.json'), 'utf8'));
const wanted = values.cases?.split(',');
const selected = wanted ? cases.filter((c) => wanted.includes(c.id)) : cases;
const models = values.models!.split(',');
const runs = Number(values.runs);
const outRoot = join(here, 'out', values.label!);

type Job = { c: Case; model: string; n: number };
const jobs: Job[] = [];
for (const c of selected) for (const model of models) for (let n = 1; n <= runs; n++) jobs.push({ c, model, n });

async function runOne({ c, model, n }: Job) {
  const dir = join(outRoot, `${c.id}__${model}__${n}`);
  await rm(dir, { recursive: true, force: true });
  const home = join(dir, 'home');
  for (const d of ['library', 'stats', 'runtime/commands', 'trash', 'logs']) await mkdir(join(home, d), { recursive: true });
  const seed = seedSong(c);
  const seeded = seed ? await new Library(home).create(seed) : null;
  const prompt = values['via-prompt'] && c.promptArgs && seeded ? addPartText({ ...c.promptArgs, id: seeded.id }) : c.prompt;
  const mcp = { mcpServers: { fretline: { command: 'bun', args: [server], env: { FRETLINE_HOME: home } } } };
  await writeFile(join(dir, 'mcp.json'), JSON.stringify(mcp));
  const started = Date.now();
  const proc = Bun.spawn(
    [
      'claude',
      '-p',
      prompt,
      '--model',
      model,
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
    { cwd: dir, stdout: 'pipe', stderr: 'pipe' },
  );
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  await proc.exited;
  await writeFile(join(dir, 'transcript.jsonl'), out);
  if (err.trim()) await writeFile(join(dir, 'stderr.txt'), err);
  await writeFile(
    join(dir, 'run.json'),
    JSON.stringify({ case: c.id, model, n, seconds: (Date.now() - started) / 1000, exit: proc.exitCode }),
  );
  console.log(`${c.id} ${model} #${n}: exit ${proc.exitCode}, ${Math.round((Date.now() - started) / 1000)} s`);
  if (proc.exitCode !== 0) failed++;
}

let failed = 0;
const queue = [...jobs];
await Promise.all(
  Array.from({ length: Math.min(Number(values.jobs), queue.length) }, async () => {
    for (let j = queue.shift(); j; j = queue.shift())
      await runOne(j).catch((e) => {
        failed++;
        console.error(`${j.c.id} ${j.model}: ${e}`);
      });
  }),
);
console.log(`Done: ${jobs.length} runs in ${outRoot}${failed ? `, ${failed} failed (see transcript.jsonl and stderr.txt)` : ''}`);
if (failed) process.exitCode = 1;
