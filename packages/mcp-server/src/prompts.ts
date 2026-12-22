// Prompts (docs/05#prompts). Prompt arguments are strings on the wire.

import { completable, type McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { Library } from './library.ts';
import { PRODUCT_NAME } from './product.ts';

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

const OPEN_SONG = `the song open in ${PRODUCT_NAME} (get_app_status gives its id; if none is open, ask me which song with list_songs)`;

/** from_practice_stats: an exercise built from the bars the user's practice stats say go wrong most. */
export function weakBarsText(a: { id?: string }): string {
  return [
    `Make me a practice exercise from my weakest bars${a.id ? ` in song ${a.id}` : ''}.`,
    '',
    'Steps:',
    '1. If you have not called get_format_spec this session, call it first.',
    `2. Call get_practice_stats${a.id ? ` with id "${a.id}"` : ''}. If it says practice stats are part of Pro (pro: false), tell me that in one sentence and offer to write a technique exercise with make_exercise instead; stop there. If no practice is recorded, tell me to loop a hard part in ${PRODUCT_NAME} and grade a few passes first; stop there.`,
    '3. Pick the weakest spot: the bad hotspot with the highest badRate (prefer one in a section with at least 10 passes), else the section with the lowest goodRate. Note its section, bars, maxCleanBpm and the suggestedFocus text.',
    '4. Read that song with get_song and find those bars (fromBar and toBar are 1-based within the section). If it is an imported file (metadata only), you cannot read its notes: tell me which bars they are and write a short exercise for the technique its title, tags and the suggestedFocus point to, saying it is a guess.',
    '5. Work out what makes those bars hard: the chord or position change, the string crossing, the rhythm, the stretch, or the move into the bar from the one before (a hotspot on the first bar of a section often means the transition).',
    '6. Write a 2–8 bar exercise in the same tuning, time signature and feel, following "Exercises" in the guide: version A isolates the hard move, simplified; version B is the bars as written; version C adds the bar before so the transition is drilled. If the song is mine (meta.license "user-owned") or original, you may copy its bars and keep its license; otherwise write a new figure that drills the same move and set meta.license to "original".',
    '7. Set meta.practice: focus (the problem, e.g. "chord-change"), startTempo about 85 % of maxCleanBpm (if it is null, about 60 % of the song\'s tempo) and targetTempo the song\'s tempo. Tag it "exercise" and "from-stats". Title it after the song and the bars, and write meta.description as practice instructions that name the hard move.',
    '8. Save it with create_song, then tell me in two sentences what my stats showed and what the exercise drills.',
    '',
    'Set meta.author to "claude". Fix validation errors at exactly the reported paths and fix warnings you did not intend.',
  ].join('\n');
}

/** write_like: a new song in the style of one the user already has, without copying it. */
export function writeLikeText(a: { id?: string; changes?: string; bars?: string }): string {
  const which = a.id ? `song ${a.id}` : OPEN_SONG;
  return [
    `Write a new, original song in the style of ${which}, for me to practice in ${PRODUCT_NAME}.` +
      opt('Change from the original', a.changes) +
      opt('Length (bars)', a.bars),
    '',
    'Steps:',
    '1. If you have not called get_format_spec this session, call it first.',
    '2. Read the reference: get_song (tuning, tempo, time signature, tracks and their instruments, sections, arrangement), analyze_harmony (key and mode per section, chord movement) and review_song (groove: where the kick, snare and riff hit; techniques; how the chorus lifts). If it is an imported file (metadata only), ask me to describe its feel in a sentence, or work from its title, tags and difficulty and say so.',
    '3. Write down its style in a few lines before writing: tempo range, tuning, key and mode, meter and subdivision, groove, the techniques it uses and how often, track line-up and sounds, form and length, difficulty.',
    '4. Write a new song with that style and the changes I asked for. Use new riffs, melodies and chord progressions: do not copy or transpose its bars or patterns, and do not imitate any other existing song or artist.',
    '5. Save it with create_song, follow the next step it gives you, then tell me in two sentences what you kept from the reference and what is new.',
  ].join('\n');
}

/** arrange_for_bandmate: a part written for a bandmate's instrument and level, usually in a shared song. */
export function bandmateText(a: { instrument: string; bandmate?: string; level?: string; id?: string }): string {
  const who = a.bandmate ? `my bandmate ${a.bandmate}` : 'my bandmate';
  const which = a.id ? `song ${a.id}` : OPEN_SONG;
  return [
    `Arrange a ${a.instrument} part for ${who} in ${which}.` +
      opt('Their level', a.level ?? 'intermediate') +
      '\nThe song is shared with the band if its id starts with "shared-": then the change is for everyone in it, so be careful.',
    '',
    'Steps:',
    '1. If you have not called get_format_spec this session, call it first.',
    `2. Read the song: get_song (tracks, tuning, tempo, sections, revision, and on a shared song the notes on bars: a bandmate may already have asked for something there), analyze_harmony (key and chord per bar) and review_song (where the kick and the riff hit). If a shared song cannot be edited (${PRODUCT_NAME} offline, or I can only listen), tell me and stop.`,
    `3. If the song already has a ${a.instrument} track, arrange a new version of it for this level and keep the original. Otherwise write the part from the chords and groove, following "Adding a backing part to an existing song" in the guide.`,
    "4. Fit it to the level. Beginner: roots and fifths on strong beats, mostly quarter and eighth notes, one position, few techniques. Intermediate: the song's rhythm with passing notes, shifts only between sections. Advanced: the full part, fills and the techniques the style calls for. Use their instrument's usual tuning and range unless the song needs another.",
    `5. Add it as one new track named "${a.instrument}${a.bandmate ? ` (${a.bandmate})` : ''}" with patch_song, using the revision from get_song. Change no other track, section, tempo or arrangement. If the song already has 8 tracks, stop and tell me.`,
    `6. On a shared song, add one note with add_note on the first bar the part plays, addressed to them: what the part does, the hardest bar and a practice tempo. If patch_song says the edit is waiting as a draft, tell me to review it in ${PRODUCT_NAME} and accept it so the band gets it.`,
    '7. Then tell me in two sentences what you arranged and what to tell them.',
    '',
    'If patch_song returns E_CONFLICT or E_EDITING, call get_song again and re-apply the change on the new revision. Fix validation errors at exactly the reported paths. Do not change meta.author or meta.license.',
  ].join('\n');
}

/** add_part (docs/21, H5): a backing part for a song that already exists, grounded by analyze_harmony. */
export function addPartText(a: { part: string; id?: string; style?: string; bars?: string }): string {
  const which = a.id ? `song ${a.id}` : OPEN_SONG;
  return [
    `Add a ${a.part} part to ${which}, written by you to fit the song as it is.` +
      opt('Style or feel', a.style) +
      opt('Bars', a.bars ? `${a.bars} (play nothing elsewhere)` : undefined),
    '',
    'Steps:',
    '1. If you have not called get_format_spec this session, call it first.',
    '2. Read the song: get_song (tracks, tempo, sections, arrangement, patterns, revision), analyze_harmony (key per section and chord per bar; trust a key or chord label the song sets over an inferred one, and decide a chord marked "?" from the bass and guitar notes yourself) and review_song (rhythm grid per bar and track: where the kick and the riff hit).',
    '3. Write the part as one new track, following "Adding a backing part to an existing song" in the guide: lock to the kick and the riff, play every chord, stay out of the melody\'s register and rhythm, and give each section its own version with fills or approach notes into section changes. Use the instrument and tuning that fit the part (bass: the bass tuning from the spec).',
    '4. Save it with patch_song (add the track to /tracks, its patterns to /patterns, and its entry to each bar where it plays; for long songs, several patch_song calls). Change nothing else: the other tracks, sections, tempo, key and arrangement are mine. If the song already has 8 tracks, stop and tell me. If it already has a part like this one, add the new one anyway and say so.',
    "5. When it is saved, call critique_song with the id, my request and track set to the new track's id, and do what it says.",
    '6. Then tell me in one or two sentences what you added and how it fits the song.',
    '',
    'Fix validation errors at exactly the reported paths and fix warnings you did not intend. Do not change meta.author or meta.license.',
  ].join('\n');
}

const one = (text: string) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }] });

export function registerPrompts(server: McpServer, lib: Library) {
  // Song ids complete from the library: an id prefix, or any word of the title.
  const songId = (describe: string) =>
    completable(z.string().describe(describe), async (v) => {
      const q = (v ?? '').toLowerCase();
      const songs = await lib.list().catch(() => []);
      return songs
        .filter((s) => s.id.toLowerCase().startsWith(q) || s.title.toLowerCase().includes(q))
        .slice(0, 20)
        .map((s) => s.id);
    }).optional();

  server.registerPrompt(
    'write_song',
    {
      title: 'Write a song',
      description: `An original song or riff with backing tracks, saved to ${PRODUCT_NAME}.`,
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
        `Write an original song for me to practice in ${PRODUCT_NAME} and save it with create_song.\nStyle: ${style}` +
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
      title: 'Exercise from my weakest bars',
      description: 'Finds the bars your practice stats say go wrong most, works out why, and writes an exercise that drills them.',
      argsSchema: z.object({ id: songId('Song id to focus on; all recently practised songs when empty') }),
    },
    ({ id }) => one(weakBarsText({ id })),
  );

  server.registerPrompt(
    'write_like',
    {
      title: 'Write a song in the style of one of mine',
      description: "A new original song with a library song's tuning, groove, sound and form, without copying its notes.",
      argsSchema: z.object({
        id: songId(`The reference song; the song open in ${PRODUCT_NAME} when empty`),
        changes: z.string().optional().describe('e.g. "faster", "in Drop D", "add keys", "make the chorus heavier"'),
        bars: z.string().optional(),
      }),
    },
    ({ id, changes, bars }) => one(writeLikeText({ id, changes, bars })),
  );

  server.registerPrompt(
    'arrange_for_bandmate',
    {
      title: 'Arrange a part for a bandmate',
      description: "A part for a bandmate's instrument, fitted to their level, added to a (shared) song with a note for them.",
      argsSchema: z.object({
        instrument: z.string().describe('e.g. "bass", "rhythm guitar", "keys", "drums"'),
        bandmate: z.string().optional().describe('Their name, used for the track name and the note'),
        level: z.string().optional().describe('beginner, intermediate or advanced'),
        id: songId(`Song id; the song open in ${PRODUCT_NAME} when empty`),
      }),
    },
    ({ instrument, bandmate, level, id }) => one(bandmateText({ instrument, bandmate, level, id })),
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

  server.registerPrompt(
    'add_part',
    {
      title: 'Add a part to a song',
      description: 'A bass, keys, rhythm guitar or drum part written for a song that already exists, fitted to its key, chords and groove.',
      argsSchema: z.object({
        part: z.string().describe('e.g. "bass", "keys pad", "rhythm guitar", "drums"'),
        id: songId(`Song id; the song open in ${PRODUCT_NAME} when empty`),
        style: z.string().optional().describe('e.g. "walking bass", "follow the kick", "sparse piano"'),
        bars: z.string().optional().describe('e.g. "chorus only" or "bars 9-16"; the whole song when empty'),
      }),
    },
    ({ part, id, style, bars }) => one(addPartText({ part, id, style, bars })),
  );
}
