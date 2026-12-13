#!/usr/bin/env bun
// Song-quality eval, step 3 (optional): a blind LLM judge. Renders each saved song as compact text
// tab and asks a model to score it against the request. Writes judge.json next to each run, which
// score.ts picks up. The judge never sees which label (before/after) a song came from.
//
//   bun packages/mcp-server/eval/judge.ts baseline [after ...] [--model opus] [--jobs 4] [--force]

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { latestSong, renderSong } from './render.ts';
import type { Case } from './run.ts';
import { seedSong } from './seed.ts';

const here = dirname(new URL(import.meta.url).pathname);
const cases: Case[] = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8'));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    model: { type: 'string', default: 'opus' },
    jobs: { type: 'string', default: '4' },
    force: { type: 'boolean', default: false },
  },
});

const RUBRIC = `You are a demanding guitar teacher and session musician reviewing a practice piece that an AI wrote for a student. The student asked:

<request>
{PROMPT}
</request>

The piece is below in compact tab notation. Beats: d<N> = 1/N note, "." = dotted, t3:2 = triplet, r = rest, [string/fret+techniques] where string 1 is the highest; (drum pieces hit together); <keys pitches>; {chord symbol}; xN = repeated N times. Patterns are reusable one-bar parts referenced by name. Techniques: pm palm mute, lr let ring, h hammer/pull to next note, sl/ss slide to next note, v vibrato, vw wide vibrato, ac accent, g ghost, ph pinch harmonic, tap, x = dead note.

Work out what it sounds like (compute pitches from tuning + fret), then score each 1–10, where 5 = competent but generic, 8 = what a good session player would write, 10 = excellent:
- fit: does it deliver what was asked (style, feel, key, tuning, length, techniques, instruments)?
- guitar: idiomatic, musical, well-voiced, correct chord labels, good phrasing for the genre (for a no-guitar request, score the lead-ready backing instead)
- rhythm_section: do drums and bass groove, fit the genre, and lock with the guitar and each other? (10 if the request has none and it correctly has none)
- playability: physically playable by the target level, sensible fingering and positions, good practice value
- arrangement: structure, variation, dynamics, transitions, fills, a real ending (or a clean loop point for loops/exercises)
- overall

Then list the 3 most important concrete problems (with bar/pattern references), most important first. Be specific and musical; don't praise.

Reply with only JSON: {"fit":n,"guitar":n,"rhythm_section":n,"playability":n,"arrangement":n,"overall":n,"problems":["...","...","..."]}

<piece>
{SONG}
</piece>`;

const dirs: string[] = [];
for (const label of positionals) {
  const root = join(here, 'out', label);
  for (const d of readdirSync(root).sort()) {
    const dir = join(root, d);
    if (existsSync(join(dir, 'run.json')) && (values.force || !existsSync(join(dir, 'judge.json')))) dirs.push(dir);
  }
}

async function judge(dir: string) {
  const run = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'));
  const c = cases.find((x) => x.id === run.case)!;
  const song = latestSong(join(dir, 'home'));
  if (!song) return;
  const e = c.expect as { addPart?: string };
  const seed = e.addPart ? seedSong(c) : null;
  const added = seed ? song.tracks.find((t) => !seed.tracks.some((o) => o.id === t.id)) : undefined;
  // add_part cases: the rest of the song is the student's own, so score the added part in it.
  const request = added
    ? `${c.prompt}\n\n(The student wrote the rest of the song. Only the ${added.kind} track "${added.name}" was added by the AI: score that part and how it fits the song, not the student's parts.)`
    : c.prompt;
  const prompt = RUBRIC.replace('{PROMPT}', request).replace('{SONG}', renderSong(song));
  const proc = Bun.spawn(
    ['claude', '-p', prompt, '--model', values.model!, '--tools', '', '--setting-sources', '', '--output-format', 'json'],
    {
      cwd: dir,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  );
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  const res = JSON.parse(out);
  const m = /\{[\s\S]*\}/.exec(res.result ?? '');
  if (!m) throw new Error(`no JSON from judge: ${String(res.result).slice(0, 200)}`);
  const scores = JSON.parse(m[0].replace(/```(json)?/g, ''));
  await writeFile(join(dir, 'judge.json'), JSON.stringify({ model: values.model, cost: res.total_cost_usd, ...scores }, null, 2));
  console.log(`${run.case} ${run.model}: overall ${scores.overall}`);
}

const queue = [...dirs];
await Promise.all(
  Array.from({ length: Math.min(Number(values.jobs), queue.length) }, async () => {
    for (let d = queue.shift(); d; d = queue.shift()) await judge(d).catch((e) => console.error(`${d}: ${e}`));
  }),
);
