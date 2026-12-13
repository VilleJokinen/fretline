// Zod schema for Fretline Song JSON v1 (docs/03-song-format.md).
//
// The schema checks structure and the ranges that have no dedicated diagnostic code.
// Values that do have one (ids E005, durations and tuplets E012, pitches E033, techniques E040,
// drum pieces E035, track/section counts E003, format/version E002) are deliberately loose
// here, so the validator can report them with a specific code and a hint.

import { z } from 'zod';
import { BEND_PRESETS, DYNAMICS, INSTRUMENT_NAMES, TRACK_KINDS } from './constants.ts';
import { TIME_SIGNATURE_DENOMINATORS } from './timing.ts';

const point = z.tuple([z.number(), z.number()]);

export const TimeSignatureSchema = z.tuple([
  z.number().int().min(1).max(32),
  z.union(TIME_SIGNATURE_DENOMINATORS.map((d) => z.literal(d))),
]);

const BendAmount = z.enum(BEND_PRESETS);

export const BendSchema = z.union([
  z.strictObject({ type: BendAmount }),
  z.strictObject({ type: z.literal('bendRelease'), amount: BendAmount }),
  z.strictObject({ type: z.literal('prebend'), amount: BendAmount }),
  z.strictObject({ type: z.literal('custom'), points: z.array(point).min(2).max(16) }),
]);

export const WhammySchema = z.union([
  z.strictObject({ type: z.literal('dive'), amount: z.number() }),
  z.strictObject({ type: z.literal('dip'), amount: z.number() }),
  z.strictObject({ type: z.literal('custom'), points: z.array(point).min(2).max(16) }),
]);

export const NoteSchema = z.strictObject({
  s: z.number().int(),
  f: z.union([z.number().int(), z.literal('x')]),
  tech: z.array(z.string()).optional(),
  bend: BendSchema.optional(),
  tie: z.boolean().optional(),
});

export const BeatSchema = z.strictObject({
  d: z.number(),
  dots: z.number().int().min(0).max(2).optional(),
  tuplet: z.tuple([z.number().int(), z.number().int()]).optional(),
  rest: z.boolean().optional(),
  notes: z.array(NoteSchema).optional(),
  drums: z.array(z.string()).optional(),
  pitches: z.array(z.string()).optional(),
  chord: z.string().max(24).optional(),
  pick: z.enum(['down', 'up']).optional(),
  tremolo: z.union([z.literal(8), z.literal(16), z.literal(32)]).optional(),
  whammy: WhammySchema.optional(),
  dynamic: z.enum(DYNAMICS).optional(),
  text: z.string().max(200).optional(),
  times: z.number().int().min(1).max(64).optional(),
  flam: z.boolean().optional(),
  accent: z.boolean().optional(),
});

export const TrackEntrySchema = z.strictObject({
  beats: z.array(BeatSchema).optional(),
  pattern: z.string().optional(),
});

export const BarSchema = z.strictObject({
  /** Stable bar id for live shared editing (docs/22, ADR 0011). Optional; kept by every edit op. */
  id: z.string().optional(),
  tempo: z.number().min(20).max(400).optional(),
  timeSignature: TimeSignatureSchema.optional(),
  marker: z.string().max(120).optional(),
  tracks: z.record(z.string(), TrackEntrySchema).optional(),
});

export const SectionSchema = z.strictObject({
  id: z.string(),
  name: z.string().min(1).max(40),
  repeat: z.number().int().min(1).max(16).optional(),
  /** Key of this section when it differs from `song.key`, e.g. after a key change (docs/21). Optional. */
  key: z.string().max(24).optional(),
  bars: z.array(BarSchema).min(1).max(64),
});

export const PatternSchema = z.strictObject({
  kind: z.enum(TRACK_KINDS),
  beats: z.array(BeatSchema).min(1),
});

export const TrackSchema = z.strictObject({
  id: z.string(),
  name: z.string().min(1).max(40),
  kind: z.enum(TRACK_KINDS),
  instrument: z.enum(INSTRUMENT_NAMES).optional(),
  tuning: z.array(z.string()).optional(),
  tuningName: z.string().max(40).optional(),
  capo: z.number().int().min(0).max(12).optional(),
  frets: z.number().int().min(12).max(30).optional(),
  role: z.enum(['lead', 'rhythm', 'backing']).optional(),
  volume: z.number().min(0).max(1).optional(),
  pan: z.number().min(-1).max(1).optional(),
});

export const PracticeSchema = z.strictObject({
  focus: z.array(z.string().max(40)).max(16).optional(),
  startTempo: z.number().min(20).max(400).optional(),
  targetTempo: z.number().min(20).max(400).optional(),
  stepPercent: z.number().min(1).max(50).optional(),
  notes: z.string().max(2000).optional(),
});

export const MetaSchema = z.strictObject({
  id: z.string().optional(),
  title: z.string().min(1).max(120),
  artist: z.string().max(120).optional(),
  author: z.enum(['claude', 'user', 'import']).optional(),
  description: z.string().max(2000).optional(),
  tags: z
    .array(z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Tags are lowercase kebab-case, e.g. "palm-mute"'))
    .max(16)
    .optional(),
  difficulty: z.number().int().min(1).max(5).optional(),
  practice: PracticeSchema.optional(),
  license: z.enum(['original', 'user-owned', 'public-domain']).optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
  /** Library revision, set by the writer: 1 on create, +1 per write (docs/05#concurrency). */
  revision: z.number().int().min(1).optional(),
  /** Who wrote this revision: set by the writer (MCP server: claude; app: user). */
  updatedBy: z.enum(['claude', 'user']).optional(),
  /** Others who changed a song after its author, e.g. ["user"] on a Claude song edited in the app. */
  editedBy: z
    .array(z.enum(['claude', 'user']))
    .max(2)
    .optional(),
});

export const SongSchema = z.strictObject({
  format: z.string(),
  version: z.number(),
  meta: MetaSchema,
  tempo: z.number().min(20).max(400),
  timeSignature: TimeSignatureSchema,
  key: z.string().max(24).optional(),
  tracks: z.array(TrackSchema).min(1),
  patterns: z.record(z.string(), PatternSchema).optional(),
  sections: z.array(SectionSchema).min(1),
  arrangement: z.array(z.string()).min(1).optional(),
});

export type Song = z.infer<typeof SongSchema>;
export type Meta = z.infer<typeof MetaSchema>;
export type Track = z.infer<typeof TrackSchema>;
export type Section = z.infer<typeof SectionSchema>;
export type Bar = z.infer<typeof BarSchema>;
export type TrackEntry = z.infer<typeof TrackEntrySchema>;
export type Pattern = z.infer<typeof PatternSchema>;
export type Beat = z.infer<typeof BeatSchema>;
export type Note = z.infer<typeof NoteSchema>;
export type Bend = z.infer<typeof BendSchema>;
export type Whammy = z.infer<typeof WhammySchema>;
