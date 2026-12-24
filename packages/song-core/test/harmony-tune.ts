import type { Beat, Song } from '../src/schema.ts';
import type { CorpusTune } from './harmony-corpus.ts';

const beats = (bar: string): Beat[] =>
  bar
    .trim()
    .split(/\s+/)
    .map((tok) => {
      const [p, d] = tok.split('/');
      return p === 'r' ? { d: Number(d), rest: true } : { d: Number(d), pitches: p!.split('+') };
    });

/** A tune of the corpus as a song, one keys track per part. */
export const tuneSong = (t: CorpusTune, parts: readonly ('melody' | 'backing')[]): Song => ({
  format: 'fretline.song',
  version: 1,
  meta: { title: t.title, author: 'user' },
  tempo: 100,
  timeSignature: t.timeSignature as Song['timeSignature'],
  tracks: parts.map((id) => ({ id, name: id, kind: 'keys' as const })),
  sections: [
    {
      id: 'a',
      name: 'A',
      bars: t.melody.map((_, i) => ({ tracks: Object.fromEntries(parts.map((id) => [id, { beats: beats(t[id][i]!) }])) })),
    },
  ],
});
