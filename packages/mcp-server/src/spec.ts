// get_format_spec and the spec/guide resources. The docs are embedded at build time, so the compiled
// binary carries them (docs/05#resources).

import { BASS_FOR_GUITAR, BASS_TUNINGS, GUITAR_TUNINGS } from '@fretline/song-core';
import { join } from 'node:path';
import format from '../../../docs/03-song-format.md' with { type: 'text' };
import guide from '../../../docs/13-authoring-guide.md' with { type: 'text' };
import { readJson } from './fs.ts';
import { PRODUCT_NAME } from './product.ts';

export const SPEC_SECTIONS = ['all', 'beats', 'techniques', 'drums', 'examples'] as const;
export type SpecSection = (typeof SPEC_SECTIONS)[number];

export const formatSpecText = format;
/** The guide minus its note to human editors (everything above the first rule). */
export const authoringGuideText = guide.includes('\n---\n') ? guide.slice(guide.indexOf('\n---\n') + 5).trim() : guide;

/** `## heading` blocks of a markdown document, keyed by heading text. */
function blocks(md: string): Map<string, string> {
  const out = new Map<string, string>();
  const parts = md.split(/\n(?=#{2,3} )/);
  for (const p of parts) {
    const m = /^#{2,3} (.+)/.exec(p);
    if (m) out.set(m[1]!.trim(), p.trim());
  }
  return out;
}

const pick = (md: string, headings: string[]) => {
  const b = blocks(md);
  return headings.map((h) => b.get(h) ?? '').filter(Boolean);
};

/** Format sections that matter to an author; conversion and versioning internals are left out. */
const FORMAT_FOR_AUTHORS = [
  'Top-level structure',
  '`meta`',
  '`tracks[]`',
  '`sections[]`',
  'Bar',
  'Patterns',
  'Beat',
  'Duration math (ticks)',
  'Note (guitar / bass)',
  'Technique tokens',
  'Bends',
  'Whammy (beat-level)',
  'Drums',
  'Keys',
];

const SECTION_HEADINGS: Record<Exclude<SpecSection, 'all'>, { format: string[]; guide: string[] }> = {
  beats: { format: ['Bar', 'Patterns', 'Beat', 'Duration math (ticks)'], guide: ['Hard rules', 'Common mistakes (and fixes)'] },
  techniques: { format: ['Note (guitar / bass)', 'Technique tokens', 'Bends', 'Whammy (beat-level)'], guide: ['Making it playable'] },
  drums: { format: ['Drums', 'Keys'], guide: ['Sounding like a band', 'Arrangement', 'Making it sound good on a synth'] },
  examples: { format: ['Complete example'], guide: ['Minimal valid song'] },
};

export interface UserDefaults {
  tuningName: string;
  tuning: string[];
}

/** The user's default tuning from settings.json (`claude.defaultTuning`), else Standard E. */
export async function userDefaults(root: string): Promise<UserDefaults> {
  const settings = await readJson<{ claude?: { defaultTuning?: unknown }; tunings?: { name?: string; strings?: string[] }[] }>(
    join(root, 'settings.json'),
  );
  const wanted = settings?.claude?.defaultTuning;
  if (Array.isArray(wanted) && wanted.every((s) => typeof s === 'string')) return { tuningName: 'custom', tuning: wanted };
  if (typeof wanted === 'string') {
    const custom = settings?.tunings?.find((t) => t.name === wanted && Array.isArray(t.strings));
    if (custom?.strings) return { tuningName: wanted, tuning: custom.strings };
    if (GUITAR_TUNINGS[wanted]) return { tuningName: wanted, tuning: GUITAR_TUNINGS[wanted] };
  }
  return { tuningName: 'Standard E', tuning: GUITAR_TUNINGS['Standard E']! };
}

function header(d: UserDefaults): string {
  const bassName = BASS_FOR_GUITAR[d.tuningName];
  const bass = bassName ? BASS_TUNINGS[bassName] : undefined;
  return [
    `# ${PRODUCT_NAME} Song JSON v1: format spec`,
    '',
    `User's default guitar tuning: **${d.tuningName}** \`${JSON.stringify(d.tuning)}\` (string 1 = highest).` +
      (bass ? ` Matching bass: \`${JSON.stringify(bass)}\`.` : ''),
    'Named tunings, string 1 → lowest. Give the bass the tuning matching the guitar so they share the low note:',
    ...Object.entries(GUITAR_TUNINGS).map(([n, t]) => {
      const b = BASS_FOR_GUITAR[n];
      return `- ${n}: guitar \`${JSON.stringify(t)}\`` + (b ? `, bass (${b}) \`${JSON.stringify(BASS_TUNINGS[b])}\`` : '');
    }),
  ].join('\n');
}

export function formatSpec(section: SpecSection, defaults: UserDefaults): string {
  if (section === 'all') {
    return [header(defaults), authoringGuideText, '# Format reference', ...pick(format, FORMAT_FOR_AUTHORS)].join('\n\n');
  }
  const h = SECTION_HEADINGS[section];
  return [header(defaults), ...pick(guide, h.guide), ...pick(format, h.format)].join('\n\n');
}
