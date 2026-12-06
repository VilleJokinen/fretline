#!/usr/bin/env bun
// Song-quality eval: blind pairwise judge. For each run present in both labels, shows the judge the
// two songs in random order (twice, swapped) and asks which is better music for the request. Less
// noisy than comparing two independent 1–10 scores. Writes pairwise-<a>-vs-<b>.json in out/.
//
//   bun packages/mcp-server/eval/pairwise.ts iter2 critic [--model opus] [--jobs 3]

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { latestSong, renderSong } from './render.ts';
import type { Case } from './run.ts';

const here = dirname(new URL(import.meta.url).pathname);
const cases: Case[] = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8'));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { model: { type: 'string', default: 'opus' }, jobs: { type: 'string', default: '3' } },
});
const [a, b] = positionals as [string, string];

const PROMPT = `You are a demanding guitar teacher and session musician. A student asked for:

<request>
{PROMPT}
</request>

Two versions were written. Notation: d<N> = 1/N note, "." dotted, t3:2 triplet, r rest, [string/fret+techniques] with string 1 highest, (drums), {chord}, xN repeats; patterns are reusable bars. Work out how each sounds, then decide which is the better piece of music for this request (fit, musicality, groove, arrangement, playability, practice value).

Reply with only JSON: {"better":"1" | "2" | "tie","margin":"slight" | "clear" | "large","why":"one sentence"}

<version-1>
{S1}
</version-1>

<version-2>
{S2}
</version-2>`;

async function ask(c: Case, s1: string, s2: string, cwd: string) {
  const prompt = PROMPT.replace('{PROMPT}', c.prompt).replace('{S1}', s1).replace('{S2}', s2);
  const proc = Bun.spawn(
    ['claude', '-p', prompt, '--model', values.model!, '--tools', '', '--setting-sources', '', '--output-format', 'json'],
    {
      cwd,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  );
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  const res = JSON.parse(out);
  const m = /\{[\s\S]*\}/.exec(res.result ?? '');
  if (!m) throw new Error(`no JSON: ${String(res.result).slice(0, 200)}`);
  return { ...JSON.parse(m[0]), cost: res.total_cost_usd as number };
}

const runs = readdirSync(join(here, 'out', a)).filter((d) => existsSync(join(here, 'out', b, d, 'run.json')));
const results: { run: string; votes: number[]; why: string[]; cost: number }[] = [];
const queue = [...runs];
await Promise.all(
  Array.from({ length: Math.min(Number(values.jobs), queue.length) }, async () => {
    for (let d = queue.shift(); d; d = queue.shift()) {
      try {
        const sa = latestSong(join(here, 'out', a, d, 'home'));
        const sb = latestSong(join(here, 'out', b, d, 'home'));
        if (!sa || !sb) continue;
        const c = cases.find((x) => x.id === JSON.parse(readFileSync(join(here, 'out', b, d, 'run.json'), 'utf8')).case)!;
        const [ra, rb] = [renderSong(sa), renderSong(sb)];
        const cwd = join(here, 'out', b, d);
        // Vote: +1 for b (the candidate), −1 for a, 0 tie; "large"/"clear" margins count double.
        const weight = (m: string) => (m === 'slight' ? 1 : 2);
        const first = await ask(c, ra, rb, cwd);
        const second = await ask(c, rb, ra, cwd);
        const v1 = first.better === 'tie' ? 0 : (first.better === '2' ? 1 : -1) * weight(first.margin);
        const v2 = second.better === 'tie' ? 0 : (second.better === '1' ? 1 : -1) * weight(second.margin);
        results.push({ run: d, votes: [v1, v2], why: [first.why, second.why], cost: first.cost + second.cost });
        console.log(`${d}: ${v1 + v2 > 0 ? b : v1 + v2 < 0 ? a : 'tie'} (${v1}, ${v2})`);
      } catch (e) {
        console.error(`${d}: ${e}`);
      }
    }
  }),
);
results.sort((x, y) => x.run.localeCompare(y.run));
await writeFile(join(here, 'out', `pairwise-${a}-vs-${b}.json`), JSON.stringify(results, null, 2));
for (const m of ['sonnet', 'opus']) {
  const rs = results.filter((r) => r.run.includes(`__${m}__`));
  if (!rs.length) continue;
  const s = rs.map((r) => r.votes[0]! + r.votes[1]!);
  console.log(
    `${m}: ${b} preferred in ${s.filter((x) => x > 0).length}, ${a} in ${s.filter((x) => x < 0).length}, even ${s.filter((x) => x === 0).length} of ${rs.length}; mean vote ${(s.reduce((p, q) => p + q, 0) / rs.length).toFixed(2)} (range −4…+4)`,
  );
}
console.log(`cost $${results.reduce((p, r) => p + r.cost, 0).toFixed(2)}`);
