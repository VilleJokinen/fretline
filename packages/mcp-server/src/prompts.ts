// Prompts (docs/05#prompts). Prompt arguments are strings on the wire.

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

const RULES = [
  'If you have not called get_format_spec this session, call it first.',
  'Write an original piece; do not reproduce or approximate copyrighted songs.',
  'Set meta.author to "claude" and meta.license to "original".',
  'For anything over ~32 bars, call validate_song before create_song. Over ~48 bars, create a skeleton with open: false and add sections with upsert_section, then open_song.',
  'Before saving, go through the "Before you save" list in the spec and fix what fails.',
  'On validation errors, fix exactly the reported paths and resubmit. Fix warnings you did not intend.',
  'When it is saved, follow the next step create_song gives you.',
  'Then tell the user in one or two sentences what you wrote and how to practice it.',
].join('\n- ');

const msg = (text: string) => ({
  messages: [{ role: 'user' as const, content: { type: 'text' as const, text: `${text}\n\nRules:\n- ${RULES}` } }],
});

const opt = (label: string, v: string | undefined) => (v ? `\n${label}: ${v}` : '');

export function registerPrompts(server: McpServer) {
  server.registerPrompt(
    'write_song',
    {
      title: 'Write a song',
      description: 'An original song or riff with backing tracks, saved to Fretline.',
      argsSchema: z.object({
        style: z.string().describe('Genre or feel, e.g. "groove metal, mid-tempo"'),
        tuning: z.string().optional(),
        tempo: z.string().optional(),
        bars: z.string().optional(),
        tracks: z.string().optional().describe('e.g. "guitar, bass, drums"'),
      }),
    },
    ({ style, tuning, tempo, bars, tracks }) =>
      msg(
        `Write an original song for me to practice in Fretline and save it with create_song.\nStyle: ${style}` +
          opt('Tuning', tuning ?? 'my default tuning from the spec') +
          opt('Tempo (BPM)', tempo) +
          opt('Length (bars)', bars) +
          opt('Tracks', tracks ?? 'guitar, bass, drums'),
      ),
  );

  server.registerPrompt(
    'make_exercise',
    {
      title: 'Make a technique exercise',
      description: 'A technique exercise with a speed-trainer range.',
      argsSchema: z.object({
        focus: z.string().describe('e.g. alternate-picking, tapping, palm-mute, legato'),
        tuning: z.string().optional(),
        level: z.string().optional().describe('beginner, intermediate or advanced'),
      }),
    },
    ({ focus, tuning, level }) =>
      msg(
        `Write a technique exercise for me and save it with create_song.\nFocus: ${focus}` +
          opt('Tuning', tuning ?? 'my default tuning from the spec') +
          opt('Level', level) +
          '\nBuild it in steps (a simpler version A, then the target version B, as separate sections). ' +
          'Set meta.practice.focus, startTempo (about 60-70 % of target) and targetTempo, tag it "exercise" plus the focus, and write meta.description as practice instructions.',
      ),
  );

  server.registerPrompt(
    'from_practice_stats',
    {
      title: 'Exercise from my practice stats',
      description: 'Reads practice stats, finds weak spots, writes a targeted exercise.',
      argsSchema: z.object({ id: z.string().optional().describe('Song id to focus on; all recent songs when empty') }),
    },
    ({ id }) =>
      msg(
        `Call get_practice_stats${id ? ` with id "${id}"` : ''} and find my weakest spot: the bad hotspot with the highest bad rate, or the section with the lowest good rate. ` +
          'Read that song with get_song, then write a short exercise that isolates the problem (same tuning and feel), and save it with create_song. ' +
          "Set startTempo to about 85 % of that section's maxCleanBpm and targetTempo to the song's tempo. Tell me what you found and what the exercise drills.",
      ),
  );

  server.registerPrompt(
    'backing_track',
    {
      title: 'Backing track',
      description: 'Bass, drums and keys over a chord progression, for improvising. No lead guitar.',
      argsSchema: z.object({
        progression: z.string().describe('e.g. "C#m A E B"'),
        style: z.string(),
        tempo: z.string(),
        bars: z.string(),
      }),
    },
    ({ progression, style, tempo, bars }) =>
      msg(
        `Write a backing track for me to improvise over and save it with create_song. Bass, drums and keys only; no guitar track.\n` +
          `Progression: ${progression}\nStyle: ${style}\nTempo (BPM): ${tempo}\nLength (bars): ${bars}\n` +
          'Use patterns and arrangement so it stays compact. Put the chord names in the bars so I can read them.',
      ),
  );
}
