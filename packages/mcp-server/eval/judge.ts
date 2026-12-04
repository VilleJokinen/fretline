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
import type { Beat, Song } from '@fretline/song-core';
import type { Case } from './run.ts';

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

/** One beat as `d8.t[6/0pm 5/2]{E5}x4`: duration, dots, t = tuplet, string/fret+techniques, chord, times. */
function beat(b: Beat): string {
  let x = `d${b.d}${'.'.repeat(b.dots ?? 0)}${b.tuplet ? `t${b.tuplet.join(':')}` : ''}`;
  if (b.rest) x += 'r';
  if (b.notes) {
    x += `[${b.notes
      .map(
        (n) =>
          `${n.s}/${n.f}${(n.tech ?? []).map((t) => `+${t}`).join('')}${n.tie ? '~' : ''}${n.bend ? `+bend:${JSON.stringify(n.bend)}` : ''}`,
      )
      .join(' ')}]`;
  }
  if (b.drums) x += `(${b.drums.join('+')})`;
  if (b.pitches) x += `<${b.pitches.join(' ')}>`;
  if (b.chord) x += `{${b.chord}}`;
  if (b.pick) x += `^${b.pick}`;
  if (b.times && b.times > 1) x += `x${b.times}`;
  return x;
}

export function renderSong(s: Song): string {
  const out: string[] = [];
  out.push(`Title: ${s.meta.title}. Tempo ${s.tempo}, time ${s.timeSignature.join('/')}, key ${s.key ?? '(none)'}.`);
  if (s.meta.description) out.push(`Description: ${s.meta.description}`);
  if (s.meta.practice) out.push(`Practice: ${JSON.stringify(s.meta.practice)}`);
  for (const t of s.tracks)
    out.push(
      `Track ${t.id}: ${t.kind}, ${t.instrument ?? 'default sound'}${t.tuning ? `, tuning string1→low ${t.tuning.join(' ')}` : ''}${t.capo ? `, capo ${t.capo}` : ''}${t.role ? `, role ${t.role}` : ''}`,
    );
  for (const [id, p] of Object.entries(s.patterns ?? {})) out.push(`Pattern ${id} (${p.kind}): ${p.beats.map(beat).join(' ')}`);
  out.push(`Arrangement: ${(s.arrangement ?? s.sections.map((x) => x.id)).join(' → ')}`);
  for (const sec of s.sections) {
    out.push(`\n== Section ${sec.id} "${sec.name}"${sec.repeat ? ` ×${sec.repeat}` : ''}`);
    sec.bars.forEach((bar, i) => {
      const extra = [
        bar.tempo && `tempo ${bar.tempo}`,
        bar.timeSignature && `time ${bar.timeSignature.join('/')}`,
        bar.marker && `"${bar.marker}"`,
      ]
        .filter(Boolean)
        .join(', ');
      out.push(`Bar ${i + 1}${extra ? ` (${extra})` : ''}`);
      for (const [tid, e] of Object.entries(bar.tracks ?? {}))
        out.push(`  ${tid}: ${e.pattern ? `pattern ${e.pattern}` : (e.beats ?? []).map(beat).join(' ')}`);
    });
  }
  return out.join('\n');
}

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

function latestSong(home: string): Song | null {
  const lib = join(home, 'library');
  if (!existsSync(lib)) return null;
  let best: { t: string; song: Song } | null = null;
  for (const id of readdirSync(lib)) {
    const f = join(lib, id, 'song.json');
    if (!existsSync(f)) continue;
    const song = JSON.parse(readFileSync(f, 'utf8')) as Song;
    const t = String(song.meta?.updatedAt ?? '');
    if (!best || t > best.t) best = { t, song };
  }
  return best?.song ?? null;
}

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
  const prompt = RUBRIC.replace('{PROMPT}', c.prompt).replace('{SONG}', renderSong(song));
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
