/**
 * What is different between two versions of a song, in words for the history: "Rhythm Guitar in bars 3–4 of Verse; added Bass".
 * Only what the two songs hold is said. A bar is a written one, numbered as in the later version.
 */
import {
  parsePitch,
  partNameAt,
  tuningWords,
  writtenBars,
  type ExpandedBar,
  type Section,
  type Song,
  type Track,
} from '@fretline/song-core';

const text = (v: unknown) => JSON.stringify(v) ?? '';
const counted = (n: number) => (n === 1 ? '1 bar' : `${n} bars`);

/** Notes of a track in a bar, without where they are written; a bar of only rests is as good as none. */
function notesOf(bar: ExpandedBar, track: string): string {
  const beats = bar.tracks[track]?.beats ?? [];
  if (beats.every((b) => b.rest && !b.chord && !b.text)) return '';
  return text(beats.map(({ src: _s, units: _u, ...b }) => Object.entries(b).sort(([a], [c]) => (a < c ? -1 : 1))));
}

/** Bars (from 0) as "bar 3", "bars 3–6", "bars 3, 5–6", and when they lie wide apart, how many there are. */
function barWords(bars: readonly number[]): string {
  const runs: [number, number][] = [];
  for (const b of bars) {
    const last = runs.at(-1);
    if (last && last[1] === b - 1) last[1] = b;
    else runs.push([b, b]);
  }
  if (runs.length > 3) return `${counted(bars.length)} between ${bars[0]! + 1} and ${bars.at(-1)! + 1}`;
  return `${bars.length === 1 ? 'bar' : 'bars'} ${runs.map(([a, b]) => (a === b ? `${a + 1}` : `${a + 1}–${b + 1}`)).join(', ')}`;
}

/** The part they are all in, as " of Verse 2". */
function inPart(song: Song, bars: readonly number[]): string {
  const names = new Set(bars.map((b) => partNameAt(song, b)));
  const [name] = names;
  return names.size === 1 && name ? ` of ${name}` : '';
}

function trackChanges(before: Song, after: Song): string[] {
  const out: string[] = [];
  const old = new Map(before.tracks.map((t) => [t.id, t]));
  for (const t of after.tracks) if (!old.has(t.id)) out.push(`added ${t.name}`);
  for (const t of before.tracks) if (!after.tracks.some((x) => x.id === t.id)) out.push(`removed ${t.name}`);
  for (const t of after.tracks) {
    const was = old.get(t.id);
    if (!was) continue;
    if (was.name !== t.name) out.push(`renamed ${was.name} to ${t.name}`);
    if (text(was.tuning) !== text(t.tuning) && t.tuning)
      out.push(`${t.name} tuned to ${tuningWords(t.tuning.map((p) => parsePitch(p) ?? 0))}`);
    if ((was.capo ?? 0) !== (t.capo ?? 0)) out.push(t.capo ? `capo ${t.capo} on ${t.name}` : `no capo on ${t.name}`);
    if (was.instrument !== t.instrument) out.push(`the sound of ${t.name}`);
    const rest = ({ id: _i, name: _n, tuning: _t, tuningName: _tn, capo: _c, instrument: _in, ...x }: Track) => x;
    if (text(rest(was)) !== text(rest(t))) out.push(`the settings of ${t.name}`);
  }
  if (!out.length && text(before.tracks.map((t) => t.id)) !== text(after.tracks.map((t) => t.id))) out.push('the order of the tracks');
  return out;
}

/** Parts by their id. `bars` is how many bars came or went with whole parts. */
function partChanges(before: Song, after: Song): { words: string[]; bars: number } {
  const words: string[] = [];
  const old = new Map(before.sections.map((s) => [s.id, s]));
  const now = new Map(after.sections.map((s) => [s.id, s]));
  let bars = 0;
  const whole = (verb: string, s: Section, sign: 1 | -1) => {
    words.push(`${verb} the part ${s.name}, ${counted(s.bars.length)}`);
    bars += sign * s.bars.length;
  };
  for (const s of after.sections) if (!old.has(s.id)) whole('added', s, 1);
  for (const s of before.sections) if (!now.has(s.id)) whole('removed', s, -1);
  const plays = (song: Song) => (song.arrangement ?? song.sections.map((s) => s.id)).filter((id) => old.has(id) && now.has(id));
  for (const s of after.sections) {
    const was = old.get(s.id);
    if (!was) continue;
    if (was.name !== s.name) words.push(`renamed ${was.name} to ${s.name}`);
    if ((was.repeat ?? 1) !== (s.repeat ?? 1)) words.push(`${s.name} played ${s.repeat ?? 1}×`);
    if (was.key !== s.key) words.push(s.key ? `the key of ${s.name}: ${s.key}` : `no key of its own for ${s.name}`);
  }
  if (text(plays(before)) !== text(plays(after))) words.push('the order of the parts');
  return { words, bars };
}

function noteChanges(before: Song, after: Song, withParts: number): string[] {
  const was = writtenBars(before);
  const now = writtenBars(after);
  // A track that came or went is said as such, not as all its bars.
  const both = after.tracks.filter((t) => before.tracks.some((x) => x.id === t.id));
  const look = (b: ExpandedBar) => both.map((t) => notesOf(b, t.id)).join('|');
  const more = now.length - was.length;

  if (more !== 0) {
    const [a, b] = [was.map(look), now.map(look)];
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
    const [gone, came] = [a.length - head - tail, b.length - head - tail];
    const range = (n: number, from: number) => Array.from({ length: n }, (_, i) => from + i);
    // Only whole parts came or went, and nothing else is different.
    if (more === withParts && (!gone || !came)) return [];
    if (!gone) return [`added ${barWords(range(came, head))}${inPart(after, range(came, head))}`];
    if (!came) return [`removed ${barWords(range(gone, head))}${inPart(before, range(gone, head))}`];
    return [
      `${barWords(range(came, head))}${inPart(after, range(came, head))}`,
      more > 0 ? `${counted(more)} longer` : `${counted(-more)} shorter`,
    ];
  }

  const out: string[] = [];
  const byBars = new Map<string, { bars: number[]; tracks: string[] }>();
  for (const t of both) {
    const bars = now.flatMap((b, i) => (notesOf(b, t.id) === notesOf(was[i]!, t.id) ? [] : [i]));
    if (!bars.length) continue;
    const same = byBars.get(text(bars));
    if (same) same.tracks.push(t.name);
    else byBars.set(text(bars), { bars, tracks: [t.name] });
  }
  for (const { bars, tracks } of byBars.values()) {
    const who = tracks.length > 2 ? `${tracks.length} tracks` : tracks.join(' and ');
    out.push(`${who} in ${barWords(bars)}${inPart(after, bars)}`);
  }
  const differ = (what: (b: ExpandedBar) => unknown) => now.flatMap((b, i) => (text(what(b)) === text(what(was[i]!)) ? [] : [i]));
  const say = (words: string, bars: number[]) => bars.length && out.push(`${words} ${barWords(bars)}`);
  say(
    'the speed in',
    differ((b) => b.tempoChange),
  );
  if (text(before.timeSignature) === text(after.timeSignature))
    say(
      'the meter in',
      differ((b) => b.timeSignature),
    );
  say(
    'the text at',
    differ((b) => b.marker),
  );
  return out;
}

/** Everything that changed, the most telling first. Empty when the songs are the same but for who saved them and when. */
export function songChanges(before: Song, after: Song): string[] {
  const { meta: a, ...songA } = before;
  const { meta: b, ...songB } = after;
  const parts = partChanges(before, after);
  const out = [...trackChanges(before, after), ...parts.words, ...noteChanges(before, after, parts.bars)];
  if (before.tempo !== after.tempo) out.push(`speed ${before.tempo} to ${after.tempo} BPM`);
  if (text(before.timeSignature) !== text(after.timeSignature))
    out.push(`meter ${before.timeSignature.join('/')} to ${after.timeSignature.join('/')}`);
  if (before.key !== after.key) out.push(after.key ? `key ${after.key}` : 'no key');
  if (a.title !== b.title) out.push(`named “${b.title}”`);
  if ((a.artist ?? '') !== (b.artist ?? '')) out.push(b.artist ? `artist ${b.artist}` : 'no artist');
  if ((a.description ?? '') !== (b.description ?? '')) out.push('the description');
  if (text(a.tags ?? []) !== text(b.tags ?? [])) out.push('the tags');
  if (text(a.practice) !== text(b.practice)) out.push('the practice notes');
  if (a.difficulty !== b.difficulty) out.push('the difficulty');
  // Something this doesn't know, or the same notes written another way.
  if (!out.length && text(songA) !== text(songB)) out.push('how it is written, not how it sounds');
  return out;
}

/** The first few as one line: "Added Bass; speed 120 to 140 BPM; and 2 more". */
export function changeWords(changes: readonly string[], most = 3): string {
  if (!changes.length) return 'Nothing in the song changed';
  // One more is as short as "and 1 more".
  const shown = changes.length <= most + 1 ? changes : changes.slice(0, most);
  const line = [...shown, ...(shown.length < changes.length ? [`and ${changes.length - shown.length} more`] : [])].join('; ');
  return line[0]!.toUpperCase() + line.slice(1);
}
