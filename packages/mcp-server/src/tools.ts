// The MCP tools (docs/05#tools). Descriptions are the model's manual: first sentence what, second when,
// then the most common mistake. Each stays under 600 characters.

import {
  analyzeHarmony,
  barRanges,
  EditError,
  guessMelodyTrack,
  hasNotesIn,
  harmonizeLine,
  writtenBars,
  type Diagnostic,
  type Song,
} from '@fretline/song-core';
import { analysisText, barLabel, harmonizeText } from './harmony.ts';
import { validateFull } from '@fretline/song-core/roundtrip';
import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { ServerContext } from './context.ts';
import { ToolError } from './errors.ts';
import { applyPatch, type PatchOp } from './patch.ts';
import { isSharedId, type SharedDraftInfo } from './library.ts';
import { diagnosticsText, fail, guard, ok } from './result.ts';
import { critiqueBrief } from './critique.ts';
import { reviewSong } from './review.ts';
import { listTakes } from './takes.ts';
import {
  compareVersions,
  queueAudio,
  queueMixer,
  queueOpen,
  queuePlayback,
  proLocked,
  readAppStatus,
  readAudioStatus,
  SOUND_PACK_FILE,
} from './runtime.ts';
import { SERVER_VERSION } from './version.ts';
import { formatSpec, SPEC_SECTIONS, userDefaults } from './spec.ts';
import { practiceStats } from './stats.ts';
import { LARGE_SONG_CHARS, songOutline, songSection } from './outline.ts';
import { parseSelection, resolveSelection, selectionText } from './selection.ts';
import { PRODUCT_NAME } from './product.ts';

// The full Song schema is ~9.5 KB of JSON Schema and would be repeated in several tools on every turn,
// and SDK-side rejection would hide our diagnostics. Tools take a loose object and validate() does the
// real work (docs/14 Q5).
const songInput = z
  .union([z.record(z.string(), z.unknown()), z.string()])
  .describe(`A complete ${PRODUCT_NAME} Song JSON v1 document (object, or a JSON string). Call get_format_spec for the format.`);
const id = z.string().describe(`Song id from list_songs (26 characters), or shared-… for the shared song open in ${PRODUCT_NAME}.`);
const baseRevision = z.number().int().min(1).describe('The revision from get_song; rejected (E_CONFLICT) if the song changed since.');

const COMMON_MISTAKES =
  'Every beat needs its own `d`. Bars must add up exactly to the time signature. Tuning is listed from string 1 (highest) to the lowest string.';

interface Checked {
  song?: Song;
  diagnostics: Diagnostic[];
  ok: boolean;
}

function check(input: unknown): Checked {
  const r = validateFull(input);
  return { ok: r.ok && !!r.song, diagnostics: r.diagnostics, ...(r.song ? { song: r.song } : {}) };
}

const counts = (d: Diagnostic[]) => {
  const e = d.filter((x) => x.severity === 'error').length;
  const w = d.filter((x) => x.severity === 'warning').length;
  return `${e} error${e === 1 ? '' : 's'}, ${w} warning${w === 1 ? '' : 's'}`;
};

/** Warnings are saved, not rejected: list them in the text and say how to fix the unintended ones. */
function warningNote(d: Diagnostic[]): string {
  const w = d.filter((x) => x.severity === 'warning');
  if (!w.length) return '';
  return `\nFix any warning you didn't intend with patch_song (baseRevision from this result):\n${diagnosticsText(w)}`;
}

function invalid(c: Checked) {
  return fail('E_INVALID', `The song has ${counts(c.diagnostics)}. Fix exactly the paths below and resubmit.`, {
    diagnostics: c.diagnostics,
  });
}

/** One sentence for the edit tools (docs/34). */
const SHARED_REVIEW = 'Shared songs may draft it for review (status "drafted").';

/** What Claude tells the user about a drafted edit (docs/34): ready to review, not with the band yet. */
const DRAFTED =
  `The band doesn’t have it yet: tell the user it’s ready to review in ${PRODUCT_NAME}, in the strip above the score (Review shows Draft and Current; ` +
  'Accept sends it to the band, Discard drops it). More edits join the same draft.';

/** "bars 5–8 changed; tempo 120 → 132" for a draft. */
function draftSummary(d: SharedDraftInfo): string {
  const parts: string[] = [];
  if (d.bars.length) parts.push(`${d.bars.length === 1 ? 'bar' : 'bars'} ${barRanges(d.bars)} changed`);
  if (d.removedBars) parts.push(`${d.removedBars} ${d.removedBars === 1 ? 'bar' : 'bars'} removed`);
  parts.push(...d.other);
  return parts.join('; ') || 'no visible change';
}

/** Shown with every E_PATCH: how song paths are built, since a wrong index is the usual cause. */
const PATCH_HINT =
  'Paths index the song as get_song returns it, every index from 0: /sections/<i>/bars/<j>/tracks/<trackId>/beats/<k>/notes/<n>/f ' +
  '(bars count within their section; a track entry with "pattern" has no beats: patch /patterns/<id>/beats, which changes every bar using it). Append with "-", ' +
  'e.g. { "op": "add", "path": "/tracks/-", "value": { … } }. get_selection gives the path of each selected bar. Call get_song and retry.';

/** get_app_status when the app is closed: what to tell the user, and what still works. */
function notRunning(lastSeen: string | undefined, now: Date): string {
  const ago = lastSeen ? Math.max(0, Math.round((now.getTime() - Date.parse(lastSeen)) / 60_000)) : undefined;
  // A clean exit removes the heartbeat; a stale one means the app crashed or froze (or the computer slept).
  const state =
    ago === undefined
      ? `${PRODUCT_NAME} is not running.`
      : `${PRODUCT_NAME} stopped responding ${ago < 1 ? 'less than a minute' : ago < 120 ? `${ago} min` : `${Math.round(ago / 60)} h`} ago: it may have crashed or frozen, so ask the user to restart it if they want it.`;
  return (
    `${state} Library tools still work: list_songs, get_song, create_song and the edit tools read and save songs on disk, ` +
    'and the app shows them when it starts. open_song, control_playback and set_sound wait up to 10 minutes for the app. ' +
    `Shared songs, set_mixer and get_selection need it running. If the user wants to hear or practice a song, ask them to start ${PRODUCT_NAME}, ` +
    'then call get_app_status again.'
  );
}

/** fromBar/toBar (1-based written bars) must fall inside the song. */
function barsInRange(n: number, fromBar?: number, toBar?: number) {
  for (const [name, v] of [
    ['fromBar', fromBar],
    ['toBar', toBar],
  ] as const)
    if (v !== undefined && v > n)
      throw new ToolError('E_INVALID', `${name} ${v} is past the end: the song has ${n} written bar${n === 1 ? '' : 's'}.`);
  if (fromBar !== undefined && toBar !== undefined && toBar < fromBar) throw new ToolError('E_INVALID', 'toBar is before fromBar.');
}

export function registerTools(server: McpServer, ctx: ServerContext) {
  const { lib, log, root } = ctx;

  server.registerTool(
    'get_format_spec',
    {
      title: `Get the ${PRODUCT_NAME} song format`,
      description:
        `Returns the ${PRODUCT_NAME} Song JSON v1 format spec and authoring guide, including the user's default tuning. ` +
        'Call it once per session before writing or editing a song. Use a section (beats, techniques, drums, examples) to refresh one topic.',
      inputSchema: z.object({ section: z.enum(SPEC_SECTIONS).default('all') }),
      annotations: { readOnlyHint: true },
    },
    async ({ section }) =>
      guard(log, 'get_format_spec', async () => {
        const text = formatSpec(section, await userDefaults(root));
        return { content: [{ type: 'text', text }] };
      }),
  );

  server.registerTool(
    'list_songs',
    {
      title: 'List songs',
      description:
        `Lists songs in the ${PRODUCT_NAME} library, newest change first. Use it to find a song id before get_song, update_song or open_song. ` +
        'query matches title, artist and tags.',
      inputSchema: z.object({
        query: z.string().optional(),
        tag: z.string().optional(),
        author: z.enum(['claude', 'user', 'import']).optional(),
        limit: z.number().int().min(1).max(500).default(50),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ query, tag, author, limit }) =>
      guard(log, 'list_songs', async () => {
        const q = query?.toLowerCase();
        const songs = (await lib.list())
          .filter((s) => !tag || s.tags.includes(tag))
          .filter((s) => !author || (s.author ?? (s.kind === 'import' ? 'import' : 'user')) === author)
          .filter((s) => !q || [s.title, s.artist ?? '', ...s.tags].some((x) => x.toLowerCase().includes(q)));
        const shown = songs.slice(0, limit);
        const shared = shown.some((x) => x.shared)
          ? ` shared-… is the band’s song open in ${PRODUCT_NAME} (editable: false: offline or listen-only; draft: true: your draft waits for the user’s review).`
          : '';
        return ok(
          `${songs.length} song${songs.length === 1 ? '' : 's'}${songs.length > shown.length ? `, showing ${shown.length}` : ''}.${shared}`,
          {
            songs: shown,
            total: songs.length,
          },
        );
      }),
  );

  server.registerTool(
    'get_song',
    {
      title: 'Get a song',
      description:
        'Returns a song with its revision. Call it before update_song, patch_song or upsert_section and pass the revision as baseRevision. ' +
        'Imported files (Guitar Pro, MusicXML, alphaTex) return metadata only. A shared song returns your pending draft, if any. A large song returns an outline.',
      inputSchema: z.object({
        id,
        live: z.boolean().optional().describe('Shared: the band’s song, not your draft.'),
        section: z.string().optional().describe('Only this section (by id).'),
        full: z.boolean().optional().describe('Whole song even if large.'),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id, live, section, full }) =>
      guard(log, 'get_song', async () => {
        const s = await lib.get(id, { live: live === true });
        if (s.kind === 'import') return ok(`Imported ${s.format} file; only metadata is available.`, { ...s });
        const open = s.notes?.filter((n) => !n.resolved).length;
        const notes = s.notes ? ` Shared song with ${open} open note${open === 1 ? '' : 's'} on bars (in notes; add_note writes one).` : '';
        const draft = s.draft
          ? live
            ? ` This is the band’s song; your draft (${draftSummary(s.draft)}) still waits for the user’s review.`
            : ` This is your draft (${draftSummary(s.draft)}), waiting for the user to accept or discard it in ${PRODUCT_NAME}; the band doesn’t have it yet. Edits build on it.`
          : s.lastDraft
            ? s.lastDraft.outcome === 'accepted'
              ? ' The user accepted your last draft: the band has it.'
              : ' The user discarded your last draft: don’t send the same change again unless they ask.'
            : '';
        const { song, ...rest } = s;
        const title = `"${song.meta?.title}", revision ${s.revision}`;
        if (section) {
          const part = songSection(song, section);
          return ok(
            `Section "${section}" (index ${part.sectionIndex}) of ${title}.${draft}${notes} Patch paths into it start /sections/${part.sectionIndex}/; ` +
              'upsert_section replaces it whole.',
            { ...rest, ...part },
          );
        }
        const chars = JSON.stringify(song).length;
        if (!full && chars > LARGE_SONG_CHARS) {
          const outline = songOutline(song);
          return ok(
            `${title}, is large (${chars} characters of JSON, ${outline.sections.length} sections), so this is its outline without the bars.${draft}${notes} ` +
              'Read the sections you need with get_song and section, one per call, and edit with upsert_section or patch_song (/sections/<index>/…). ' +
              'Pass full: true only if you need everything at once; the client may cut a result this long.',
            { ...rest, large: true, chars, outline },
          );
        }
        return ok(`${title}.${draft}${notes}`, { ...s });
      }),
  );

  server.registerTool(
    'add_note',
    {
      title: 'Add a note to a bar of a shared song',
      description:
        'Pins a note to a bar (1-based, as in get_song notes) of the open shared song, shown to everyone as written by Claude. ' +
        'Optional track id. Or pass resolve (a note id) to mark a note done.',
      inputSchema: z.object({
        id,
        bar: z.number().int().min(1).optional(),
        track: z.string().max(24).optional(),
        text: z.string().max(2000).optional(),
        resolve: z.string().max(64).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ id, bar, track, text, resolve }) =>
      guard(log, 'add_note', async () => {
        if (!isSharedId(id)) throw new ToolError('E_INVALID', 'Notes on bars are only for shared songs (ids starting with "shared-").');
        if (resolve) {
          await lib.sharedNote(id, { resolve });
          return ok(`Sent: note ${resolve} resolved.`, { id, resolve });
        }
        if (bar === undefined || !text) throw new ToolError('E_INVALID', 'Pass bar and text to add a note, or resolve with a note id.');
        await lib.sharedNote(id, { bar, ...(track ? { track } : {}), text });
        return ok(
          `Sent a note on bar ${bar} to the shared song. ${PRODUCT_NAME} shows it to everyone in it now: notes are never drafted for review.`,
          {
            id,
            bar,
            track,
            text,
          },
        );
      }),
  );

  server.registerTool(
    'validate_song',
    {
      title: 'Validate a song',
      description:
        `Checks a ${PRODUCT_NAME} Song JSON v1 document without saving it. Returns every error and warning with a JSON-pointer path and a fix hint. ` +
        `Use it before create_song for anything over ~32 bars. ${COMMON_MISTAKES}`,
      inputSchema: z.object({ song: songInput }),
      annotations: { readOnlyHint: true },
    },
    async ({ song }) =>
      guard(log, 'validate_song', async () => {
        const c = check(song);
        const summary = c.ok ? `Valid (${counts(c.diagnostics)}).` : `Invalid: ${counts(c.diagnostics)}.`;
        const data = { ok: c.ok, diagnostics: c.diagnostics };
        if (!c.diagnostics.length) return ok(summary, data);
        return ok(`${summary}\n${diagnosticsText(c.diagnostics)}`, data, false);
      }),
  );

  server.registerTool(
    'review_song',
    {
      title: 'Review a song as a listener',
      description:
        'Shows a draft or saved song as a listener would check it: a rhythm grid per bar and track (kick, snare, hats, guitar, bass), ' +
        "the guitar's top line and bass notes as pitch names, facts per section, and flags (kick not on the riff, bass off the chords, " +
        'verbatim repeats, a chorus smaller than the verse, missing fills, no ending). Use it when the user asks you to review or improve a song, ' +
        'or to check an edit (pass id). It saves nothing.',
      inputSchema: z.object({
        song: songInput.optional(),
        id: id.optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ song, id: songId }) =>
      guard(log, 'review_song', async () => {
        let input: unknown = song;
        if (input === undefined) {
          if (!songId) throw new ToolError('E_INVALID', 'Pass song (a draft) or id (a saved song).');
          input = (await lib.getJson(songId)).song;
        }
        const c = check(input);
        if (!c.ok || !c.song) return invalid(c);
        const r = reviewSong(c.song);
        const warnings = c.diagnostics.filter((d) => d.severity === 'warning');
        const text = warnings.length ? `${r.text}\n\nValidator warnings:\n${diagnosticsText(warnings)}` : r.text;
        // Text only: clients such as Claude Code show structuredContent instead of the text when both are set.
        return { content: [{ type: 'text' as const, text }] };
      }),
  );

  server.registerTool(
    'critique_song',
    {
      title: 'Critique and revise a song',
      description:
        "Gives you a saved song as text tab and rhythm grids with a producer's brief, so that you critique it yourself: you name the three " +
        'changes that would most improve it as music (hook, groove, shape), then apply them with patch_song or update_song. ' +
        "Pass the user's request. The tool returns no critique of its own.",
      inputSchema: z.object({
        id,
        request: z.string().optional().describe("The user's request, in their words."),
        track: z.string().optional().describe('Id of a part you added to an existing song: critique and change only that track.'),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id: songId, request, track }) =>
      guard(log, 'critique_song', async () => {
        const stored = await lib.getJson(songId);
        const c = check(stored.song);
        if (!c.ok || !c.song) return invalid(c);
        if (track && !c.song.tracks.some((t) => t.id === track))
          throw new ToolError('E_NOT_FOUND', `No track "${track}" in this song.`, { tracks: c.song.tracks.map((t) => t.id) });
        // Text only: with structuredContent, Claude Code would show the model the JSON and drop the brief.
        return { content: [{ type: 'text' as const, text: critiqueBrief(c.song, songId, request, track) }] };
      }),
  );

  const openIfAsked = async (songId: string, open: boolean) => {
    const status = await readAppStatus(root, ctx.now().getTime());
    if (open) await queueOpen(root, { songId }, ctx.now());
    return status.running;
  };

  server.registerTool(
    'create_song',
    {
      title: 'Create a song',
      description:
        `Validates and saves a new song to the ${PRODUCT_NAME} library, then opens it in the app (open: false to skip). ` +
        `Set meta.author "claude" and meta.license "original". ${COMMON_MISTAKES} ` +
        'Before calling, check the song against the spec\'s "Before you save" list (kick and bass lock with the guitar, no section pasted unchanged, a real ending). ' +
        'For songs over ~48 bars, create a skeleton with open: false and add sections with upsert_section.',
      inputSchema: z.object({ song: songInput, open: z.boolean().default(true) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ song, open }) =>
      guard(log, 'create_song', async () => {
        const c = check(song);
        if (!c.ok || !c.song) return invalid(c);
        const saved = await lib.create(c.song);
        const appRunning = await openIfAsked(saved.id, open);
        log.info(`create_song ${saved.id} "${saved.song.meta.title}"`);
        const data = {
          id: saved.id,
          revision: saved.revision,
          appRunning,
          opened: open && appRunning,
          diagnostics: c.diagnostics,
          // In data too: clients that show structuredContent never see the text summary.
          next: `Call critique_song with id ${saved.id} and the user's request, then write your critique and revise the song as the brief says.`,
        };
        const where = !open ? 'Saved.' : appRunning ? `Saved and opening in ${PRODUCT_NAME}.` : `Saved. Open ${PRODUCT_NAME} to play it.`;
        const next = `\nNext: call critique_song with id ${saved.id} and the user's request, then write your critique and revise the song as the brief says.`;
        return ok(`${where} id ${saved.id}, revision 1, ${counts(c.diagnostics)}.${warningNote(c.diagnostics)}${next}`, data);
      }),
  );

  /** Refuse to write a song the user has unsaved edits to in the app's editor (tab editor plan, E3). */
  const notWhileEditing = async (songId: string) => {
    // Shared songs merge live edits, so a bandmate (or the user) typing doesn't block Claude.
    if (isSharedId(songId)) return;
    const { editor } = await readAppStatus(root, ctx.now().getTime());
    if (editor?.songId === songId && editor.dirty)
      throw new ToolError(
        'E_EDITING',
        `The user is editing this song in ${PRODUCT_NAME} and has unsaved changes; they are saved within 2 seconds. Wait a moment, call get_song for the new revision and re-apply your change.`,
        { songId },
      );
  };

  const save = async (tool: string, songId: string, base: number, next: unknown) => {
    const c = check(next);
    if (!c.ok || !c.song) return invalid(c);
    await notWhileEditing(songId);
    const saved = await lib.update(songId, base, c.song);
    if (isSharedId(songId) && saved.outcome?.drafted) {
      log.info(`${tool} ${songId} → drafted for review`);
      return ok(
        `Drafted, waiting for review: ${saved.outcome.message} ${DRAFTED} ` +
          `To keep working on the draft, use revision ${saved.revision} (get_song returns the draft) (${counts(c.diagnostics)}).${warningNote(c.diagnostics)}`,
        {
          id: songId,
          shared: true,
          status: 'drafted',
          revision: saved.revision,
          ...(saved.draft ? { draft: saved.draft } : {}),
          outcome: saved.outcome,
          diagnostics: c.diagnostics,
        },
      );
    }
    if (isSharedId(songId)) {
      log.info(`${tool} ${songId} → sent to the shared song`);
      const outcome = saved.outcome;
      if (saved.unconfirmed) {
        // The app reports outcomes but this edit's didn't come: it may be busy, offline or closing.
        return ok(
          `Sent, but ${PRODUCT_NAME} hasn't confirmed it yet (${counts(c.diagnostics)}). Call get_song in a few seconds: if your change is there it landed; ` +
            `if not, re-apply it to that revision. Don't resend blindly, or it may apply twice.${warningNote(c.diagnostics)}`,
          { id: songId, shared: true, status: 'unconfirmed', editId: saved.editId, diagnostics: c.diagnostics },
        );
      }
      const what = outcome
        ? `${PRODUCT_NAME} applied it: ${outcome.message}`
        : `Sent to the shared song in ${PRODUCT_NAME}; everyone in it sees the change in a moment.`;
      return ok(
        `${what} (${counts(c.diagnostics)}). Edits bandmates made meanwhile are kept. Call get_song for the new revision before changing it again; ` +
          `for big changes, send one section or a few bars per call.${warningNote(c.diagnostics)}`,
        { id: songId, shared: true, status: 'applied', ...(outcome ? { outcome } : {}), diagnostics: c.diagnostics },
      );
    }
    log.info(`${tool} ${songId} → revision ${saved.revision}`);
    return ok(`Saved revision ${saved.revision} (${counts(c.diagnostics)}).${warningNote(c.diagnostics)}`, {
      id: songId,
      revision: saved.revision,
      diagnostics: c.diagnostics,
    });
  };

  server.registerTool(
    'update_song',
    {
      title: 'Replace a song',
      description:
        'Replaces a whole song with a new version. Use it for large rewrites; prefer patch_song for small edits and upsert_section for one section. ' +
        'Pass baseRevision from get_song; E_CONFLICT means the song changed, so call get_song and re-apply. ' +
        'E_EDITING means the user has unsaved edits in the app: wait a few seconds, call get_song and re-apply. ' +
        SHARED_REVIEW,
      inputSchema: z.object({ id, baseRevision, song: songInput }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ id, baseRevision, song }) => guard(log, 'update_song', async () => save('update_song', id, baseRevision, song)),
  );

  server.registerTool(
    'upsert_section',
    {
      title: 'Add or replace a section',
      description:
        'Adds a section to a song, or replaces the section with the same id. Use it to write long songs in chunks after create_song(open: false). ' +
        'Pass arrangement to set the play order. The whole song is validated after the change. Every bar of every track must add up to the time signature. ' +
        SHARED_REVIEW,
      inputSchema: z.object({
        id,
        baseRevision,
        section: z.record(z.string(), z.unknown()).describe('One section object: { id, name, bars: [...] }.'),
        arrangement: z.array(z.string()).optional().describe('Section ids in play order, replacing the current arrangement.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ id, baseRevision, section, arrangement }) =>
      guard(log, 'upsert_section', async () => {
        const current = await lib.getJson(id);
        if (typeof section.id !== 'string')
          throw new ToolError('E_INVALID', 'section.id is required.', {
            hint: 'Pass one section, e.g. { "id": "chorus", "name": "Chorus", "bars": [ … ] }. A new id adds it; an existing id replaces that section.',
            sections: (current.song.sections ?? []).map((x) => x.id),
          });
        const sections = [...(current.song.sections ?? [])] as unknown[];
        const i = sections.findIndex((s) => (s as { id?: unknown }).id === section.id);
        if (i >= 0) sections[i] = section;
        else sections.push(section);
        const next = { ...current.song, sections, ...(arrangement ? { arrangement } : {}) };
        return save('upsert_section', id, baseRevision, next);
      }),
  );

  server.registerTool(
    'patch_song',
    {
      title: 'Patch a song',
      description:
        'Applies RFC 6902 JSON Patch operations to a song: tempo, a fret, a technique, a tag. Use it for small edits instead of resending the song. ' +
        'Paths are JSON pointers like /tempo or /sections/0/bars/2/tracks/gtr/beats/1/notes/0/f. The result is validated before saving. ' +
        SHARED_REVIEW,
      inputSchema: z.object({
        id,
        baseRevision,
        ops: z
          .array(
            z.object({
              op: z.enum(['add', 'remove', 'replace', 'move', 'copy', 'test']),
              path: z.string(),
              value: z.unknown().optional(),
              from: z.string().optional(),
            }),
          )
          .min(1)
          .max(200),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    async ({ id, baseRevision, ops }) =>
      guard(log, 'patch_song', async () => {
        const current = await lib.getJson(id);
        let next: Song;
        try {
          next = applyPatch(current.song, ops as PatchOp[]);
        } catch (e) {
          if (e instanceof ToolError && e.code === 'E_PATCH') throw new ToolError('E_PATCH', e.message, { ...e.extra, hint: PATCH_HINT });
          throw e;
        }
        return save('patch_song', id, baseRevision, next);
      }),
  );

  server.registerTool(
    'analyze_harmony',
    {
      title: 'Analyze key and chords',
      description:
        'Returns the key and scale per section and the chord per bar of a saved song (the labels it has, else inferred from the notes, with a confidence), ' +
        'and a guess of the melody track. Use it before writing harmony or a backing part for an existing song, and trust a key or chord the song sets over an inferred one. ' +
        'fromBar and toBar are 1-based written bars, as in get_selection.',
      inputSchema: z.object({
        id,
        fromBar: z.number().int().min(1).optional(),
        toBar: z.number().int().min(1).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id: songId, fromBar, toBar }) =>
      guard(log, 'analyze_harmony', async () => {
        const stored = await lib.getJson(songId);
        const c = check(stored.song);
        if (!c.ok || !c.song) return invalid(c);
        const song = c.song;
        const n = writtenBars(song).length;
        barsInRange(n, fromBar, toBar);
        const from = Math.min(fromBar ?? 1, n) - 1;
        const to = Math.min(toBar ?? n, n) - 1;
        if (to < from) throw new ToolError('E_INVALID', 'toBar is before fromBar.');
        const a = analyzeHarmony(song);
        const chords = a.chords.filter((x) => x.bar >= from && x.bar <= to).map((x) => ({ ...x, bar: x.bar + 1 }));
        return ok(analysisText(song, a, from, to), { id: songId, revision: stored.revision, ...a, chords });
      }),
  );

  server.registerTool(
    'harmonize',
    {
      title: 'Write a harmony line',
      description:
        "Writes a second guitar line that follows a melody track in 3rds (or another interval), fingered for the target's tuning, into a new track or an existing one. " +
        'Use it when the user asks for a harmony or twin guitars; then refine it with patch_song. source defaults to the tab editor selection, else the melody guess; ' +
        'fromBar/toBar (1-based written bars) default to the selection, else the whole song. Refuses an existing target that has notes there unless overwrite is true.',
      inputSchema: z.object({
        id,
        baseRevision,
        source: z.string().optional().describe('Melody track id. Pass it when you harmonize again: the guess may pick the harmony track.'),
        fromBar: z.number().int().min(1).optional(),
        toBar: z.number().int().min(1).optional(),
        interval: z.number().int().min(1).max(15).default(3).describe('Diatonic: 3 = a 3rd, 5, 6, 8 = octave, 1 = unison.'),
        semitones: z.number().int().min(-24).max(24).optional().describe('A fixed parallel interval instead of interval.'),
        direction: z.enum(['above', 'below']).default('above'),
        target: z.string().default('new').describe('"new" for a new track, or the id of an existing guitar or bass track.'),
        name: z.string().max(40).optional().describe('Name of the new track.'),
        overwrite: z.boolean().default(false),
        key: z.string().optional().describe('Override the key for every section, e.g. "Am" or "E dorian".'),
        chordAware: z.boolean().default(false),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    async (a) =>
      guard(log, 'harmonize', async () => {
        const current = await lib.getJson(a.id);
        const c0 = check(current.song);
        if (!c0.ok || !c0.song) return invalid(c0);
        const song = c0.song;
        await notWhileEditing(a.id);
        const status = await readAppStatus(root, ctx.now().getTime());
        const sel = status.editor?.songId === a.id ? parseSelection(status.editor) : null;
        const source = a.source ?? (sel ? sel.trackId : guessMelodyTrack(song));
        if (!source) throw new ToolError('E_INVALID', 'No melody track found; pass source (a guitar or bass track id).');
        if (!song.tracks.some((t) => t.id === source))
          throw new ToolError('E_NOT_FOUND', `No track "${source}".`, { tracks: song.tracks.map((t) => t.id) });
        const n = writtenBars(song).length;
        barsInRange(n, a.fromBar, a.toBar);
        let range:
          | { fromBar: number; toBar: number }
          | { trackId: string; from: { bar: number; beat: number }; to: { bar: number; beat: number } }
          | undefined;
        if (a.fromBar !== undefined || a.toBar !== undefined) {
          range = { fromBar: Math.min(a.fromBar ?? 1, n) - 1, toBar: Math.min(a.toBar ?? n, n) - 1 };
          if (range.toBar < range.fromBar) throw new ToolError('E_INVALID', 'toBar is before fromBar.');
        } else if (sel && sel.trackId === source) range = { trackId: sel.trackId, from: sel.from, to: sel.to };
        const fromBar = range ? ('fromBar' in range ? range.fromBar : range.from.bar) : 0;
        const toBar = range ? ('fromBar' in range ? range.toBar : range.to.bar) : n - 1;
        try {
          const target =
            a.target === 'new' ? { new: true as const, ...(a.name ? { name: a.name } : {}) } : { track: a.target, overwrite: a.overwrite };
          if ('track' in target && !target.overwrite && song.tracks.some((t) => t.id === target.track)) {
            const busy = hasNotesIn(song, a.target, range ?? { fromBar: 0, toBar: n - 1 }, source);
            if (busy.length)
              throw new ToolError(
                'E_EXISTS',
                `Track "${a.target}" already has notes in ${busy.length} bar${busy.length === 1 ? '' : 's'} of that range (first: ${barLabel(song, busy[0]!)}). ` +
                  'Pass overwrite: true to replace them (the user can undo from History), or target "new".',
                { bars: busy.map((b) => b + 1) },
              );
          }
          const r = harmonizeLine(song, {
            source,
            ...(range ? { range } : {}),
            voices: [
              a.semitones !== undefined
                ? { semitones: a.semitones, direction: a.direction }
                : { interval: a.interval, direction: a.direction },
            ],
            target,
            ...(a.key ? { key: a.key } : {}),
            chordAware: a.chordAware,
          });
          const c = check(r.song);
          if (!c.ok || !c.song) return invalid(c);
          const saved = await lib.update(a.id, a.baseRevision, c.song);
          log.info(`harmonize ${a.id} → ${saved.outcome?.drafted ? 'drafted for review' : `revision ${saved.revision}`}`);
          const warn = r.warnings.length
            ? `\nHarmony warnings (clashes and dropped notes; fix with patch_song if you disagree):\n${diagnosticsText(r.warnings)}`
            : '';
          const shared = isSharedId(a.id);
          const where = saved.outcome?.drafted
            ? `Drafted, waiting for review (revision ${saved.revision}). ${DRAFTED}`
            : saved.unconfirmed
              ? `Sent, but ${PRODUCT_NAME} hasn't confirmed it yet: call get_song in a few seconds to check it landed before changing it again.`
              : shared
                ? 'Sent to the shared song; everyone in it hears it in a moment. Call get_song for the new revision before changing it again.'
                : `Saved revision ${saved.revision}.`;
          const status = saved.outcome?.drafted ? 'drafted' : saved.unconfirmed ? 'unconfirmed' : shared ? 'applied' : undefined;
          return ok(`${harmonizeText(c.song, r, fromBar, toBar)} ${where}${warn}`, {
            id: a.id,
            revision: saved.revision,
            ...(status ? { status } : {}),
            ...(saved.outcome?.drafted && saved.draft ? { draft: saved.draft } : {}),
            tracks: r.tracks,
            created: r.created,
            keys: r.keys,
            dropped: r.dropped,
            overwritten: r.overwritten,
            warnings: r.warnings,
            diagnostics: c.diagnostics,
          });
        } catch (e) {
          if (e instanceof EditError) throw new ToolError('E_INVALID', e.message);
          throw e;
        }
      }),
  );

  server.registerTool(
    'delete_song',
    {
      title: 'Delete a song',
      description: 'Moves a song to the trash, where it can be recovered for 30 days. Only use it when the user asks to delete a song.',
      inputSchema: z.object({ id }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ id }) =>
      guard(log, 'delete_song', async () => {
        await notWhileEditing(id);
        const r = await lib.delete(id);
        log.info(`delete_song ${id}`);
        return ok(`Moved "${r.title}" to the trash.`, { id, trashed: true });
      }),
  );

  server.registerTool(
    'open_song',
    {
      title: `Open a song in ${PRODUCT_NAME}`,
      description:
        `Asks the ${PRODUCT_NAME} app to open a song, optionally at a section or bar, with a loop range selected, at a practice speed (0.25–2). ` +
        "Use it after editing a song, or when the user wants to practice one. If the app isn't running, it opens when the app starts within 10 minutes.",
      inputSchema: z.object({
        id,
        section: z.string().optional().describe('Section id to start at.'),
        bar: z.number().int().min(1).optional().describe('1-based bar within the section (or the song, without section).'),
        loop: z.boolean().default(false).describe('Select the section (or the whole song) as the loop range. The user turns looping on.'),
        speed: z.number().min(0.25).max(2).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ id, section, bar, loop, speed }) =>
      guard(log, 'open_song', async () => {
        const s = await lib.get(id);
        if (section && s.kind === 'json' && !s.song.sections?.some((x) => x.id === section)) {
          throw new ToolError('E_NOT_FOUND', `Song ${id} has no section "${section}".`, {
            sections: s.song.sections?.map((x) => x.id) ?? [],
          });
        }
        const status = await readAppStatus(root, ctx.now().getTime());
        const cmd = { songId: id, loop, ...(section ? { section } : {}), ...(bar ? { bar } : {}), ...(speed ? { speed } : {}) };
        await queueOpen(root, cmd, ctx.now());
        return ok(
          status.running
            ? `Opening in ${PRODUCT_NAME}.`
            : `Queued. ${PRODUCT_NAME} isn't running; it opens the song if started within 10 minutes.`,
          {
            queued: true,
            appRunning: status.running,
          },
        );
      }),
  );

  server.registerTool(
    'get_practice_stats',
    {
      title: 'Get practice stats',
      description:
        'Returns practice aggregates per song and section: passes, good rate, max clean BPM, bad-bar hotspots, suggested focus, ' +
        'and progress towards the target BPM when the song has one (goal: slowest clean section / target). ' +
        'Use it to write targeted exercises: aim at the worst hotspot, start around 85 % of its maxCleanBpm.',
      inputSchema: z.object({
        id: id.optional(),
        since: z.string().optional().describe('ISO date; only practice from then on.'),
        limit: z.number().int().min(1).max(100).default(10),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      guard(log, 'get_practice_stats', async () => {
        if (await proLocked(root))
          return ok(
            `No stats: practice stats are a Pro feature and Pro is not active in this ${PRODUCT_NAME} app. Practice is still being recorded.`,
            { songs: [], pro: false },
          );
        const songs = await practiceStats(lib, args);
        return ok(songs.length ? `Stats for ${songs.length} song${songs.length === 1 ? '' : 's'}.` : 'No practice recorded yet.', {
          songs,
        });
      }),
  );

  server.registerTool(
    'get_app_status',
    {
      title: `Get ${PRODUCT_NAME} app status`,
      description:
        `Tells whether the ${PRODUCT_NAME} app is running, which song is open, where playback is, the practice state (speed, loop, metronome, trainer), ` +
        "the mixer tracks (their index, mute, solo, volume, pan, reverb), the song's reverb, the sound settings and which tab is open (mode: play, edit or tracks). Use it to check before referring to what the user is playing or hearing, and to read the result of control_playback and set_mixer.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () =>
      guard(log, 'get_app_status', async () => {
        const [s, audio] = await Promise.all([readAppStatus(root, ctx.now().getTime()), readAudioStatus(root)]);
        const songReverb = s.reverb !== undefined ? ` This song's reverb ${Math.round(s.reverb * 100)} %.` : '';
        const sound = `Sounds: ${audio.soundFont === 'default' ? 'built-in' : audio.soundFont}, default reverb ${Math.round(audio.reverb * 100)} %.${songReverb}`;
        const selected = s.editor && parseSelection(s.editor) ? ' They have beats selected (get_selection shows them).' : '';
        const open = s.openSongId && isSharedId(s.openSongId) ? await lib.summary(s.openSongId).catch(() => undefined) : undefined;
        const shared = open?.shared
          ? ` It is a shared song${open.shared.editable ? '' : ' that can’t be edited right now (offline or listen-only)'}${
              open.shared.draft ? '; your draft of it waits for the user’s review (get_song shows it)' : ''
            }.`
          : '';
        const editing = s.editor
          ? ` The user is editing song ${s.editor.songId} in the tab editor${s.editor.dirty ? ' (unsaved changes)' : ''}.${selected}`
          : '';
        // An app newer than this server has tools this server lacks (e.g. editing shared songs in 0.10.0).
        const outdated = s.running && s.version && compareVersions(s.version, SERVER_VERSION) > 0;
        const update = outdated
          ? ` This ${PRODUCT_NAME} MCP server is ${SERVER_VERSION} but the app is ${s.version}, so some app features are missing here. ` +
            `Tell the user to update it: ${PRODUCT_NAME} Settings → Claude → Install in Claude Desktop (Claude Code: Update server), then restart Claude.`
          : '';
        return ok(
          `${s.running ? `Running${s.openSongId ? `, song ${s.openSongId} open` : ''}.${shared}${editing}` : notRunning(s.lastSeen, ctx.now())} ${sound}${update}`,
          {
            ...s,
            serverVersion: SERVER_VERSION,
            ...(outdated ? { serverOutdated: true } : {}),
            audio,
          },
        );
      }),
  );

  server.registerTool(
    'get_selection',
    {
      title: 'Get the selection in the tab editor',
      description:
        `Returns the beats the user has selected in ${PRODUCT_NAME}'s tab editor: track, section, bar within the section, the JSON pointer of each bar ` +
        '(for patch_song), the selected beats as Song JSON (times written out) and as compact tab text. Use it when the user says ' +
        '"this", "these bars" or "my selection" while editing. It reads the saved song; the editor autosaves 1.5 s after the last edit.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () =>
      guard(log, 'get_selection', async () => {
        const s = await readAppStatus(root, ctx.now().getTime());
        if (!s.running) return ok(`${PRODUCT_NAME} isn't running.`, { selection: null }, false);
        if (!s.editor) return ok("The tab editor isn't open.", { selection: null }, false);
        const sel = parseSelection(s.editor);
        if (!sel) return ok('Nothing is selected in the tab editor.', { songId: s.editor.songId, selection: null }, false);
        const song = await lib.get(s.editor.songId);
        if (song.kind !== 'json') throw new ToolError('E_NOT_JSON', 'The edited song is not Song JSON.', {});
        const view = resolveSelection(song.song, sel);
        const lag = s.editor.dirty ? '\nThe editor has edits not saved yet; call again in 2 s for the latest beats.' : '';
        return ok(`Song ${song.id} "${song.song.meta.title}", revision ${song.revision}. ${selectionText(view)}${lag}`, {
          songId: song.id,
          revision: song.revision,
          dirty: s.editor.dirty,
          selection: view,
        });
      }),
  );

  server.registerTool(
    'set_sound',
    {
      title: `Change ${PRODUCT_NAME} sound settings`,
      description:
        "Sets the app's whole-mix reverb (0–100 %, 0 = off) and/or which SoundFont plays every track: builtin, better (the GeneralUser GS pack) " +
        'or an installed file name from get_app_status. Use it only when the user asks for reverb or different sounds. ' +
        "A track's own tone is its instrument in the song (patch_song), not this. The pack must be downloaded in Settings → Audio first.",
      inputSchema: z.object({
        reverbPercent: z.number().min(0).max(100).optional(),
        soundFont: z.string().optional().describe('builtin, better, or an installed .sf2/.sf3 file name.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ reverbPercent, soundFont }) =>
      guard(log, 'set_sound', async () => {
        if (reverbPercent === undefined && soundFont === undefined)
          throw new ToolError('E_INVALID', 'Pass reverbPercent, soundFont or both.');
        const audio = await readAudioStatus(root);
        let file: string | undefined;
        if (soundFont !== undefined) {
          const want = soundFont.trim();
          if (/^(builtin|built-in|default)$/i.test(want)) file = 'default';
          else if (/^better$/i.test(want) || want === SOUND_PACK_FILE) {
            if (!audio.betterSoundsInstalled) {
              throw new ToolError(
                'E_NOT_FOUND',
                `The better-sounds pack is not downloaded. Ask the user to click Settings → Audio → Download better sounds (31 MB) in ${PRODUCT_NAME}.`,
              );
            }
            file = SOUND_PACK_FILE;
          } else if (audio.installed.includes(want)) file = want;
          else throw new ToolError('E_NOT_FOUND', `No SoundFont "${want}" is installed.`, { installed: audio.installed });
        }
        const cmd = {
          ...(reverbPercent !== undefined ? { reverb: Math.round(reverbPercent) / 100 } : {}),
          ...(file !== undefined ? { soundFont: file } : {}),
        };
        const status = await readAppStatus(root, ctx.now().getTime());
        await queueAudio(root, cmd, ctx.now());
        return ok(
          status.running
            ? `Applying in ${PRODUCT_NAME}.`
            : `Queued. ${PRODUCT_NAME} isn't running; it applies this if started within 10 minutes.`,
          { queued: true, appRunning: status.running, ...cmd },
        );
      }),
  );

  server.registerTool(
    'control_playback',
    {
      title: `Control ${PRODUCT_NAME} playback`,
      description:
        `Drives the open song in ${PRODUCT_NAME} like the dock buttons: play or pause, seek, speed (0.25–2), the loop range and loop on/off, metronome, count-in, ` +
        'and the speed trainer (needs a loop turned on). Several fields work in one call; play/pause is applied last. Use it when the user asks you to start, ' +
        'slow down or loop a part, or to run a drill. Check get_app_status afterwards. To open another song use open_song.',
      inputSchema: z.object({
        playing: z.boolean().optional().describe('true plays from the current position, false pauses.'),
        seek: z
          .object({
            section: z.string().optional().describe('Section id (Song JSON) or section name (imports).'),
            bar: z.number().int().min(1).optional().describe('1-based bar within the section, or the song without a section.'),
          })
          .optional(),
        speed: z.number().min(0.25).max(2).optional().describe('1 = 100 %.'),
        loop: z
          .object({
            enabled: z.boolean().optional(),
            section: z.string().optional().describe('Loop this section (its first pass).'),
            fromBar: z.number().int().min(1).optional().describe('First bar; within the section when section is set, else a song bar.'),
            toBar: z.number().int().min(1).optional().describe('Last bar, same counting. Defaults to fromBar, or the section end.'),
          })
          .optional()
          .describe('Pick a range with section or fromBar/toBar, and set enabled. enabled alone turns the existing range on or off.'),
        metronome: z.boolean().optional(),
        countIn: z.boolean().optional(),
        trainer: z.boolean().optional().describe('Start or stop the speed trainer; it needs a loop that is turned on.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) =>
      guard(log, 'control_playback', async () => {
        const cmd: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(args)) if (v !== undefined) cmd[k] = v;
        // An empty seek or loop object says nothing.
        for (const k of ['seek', 'loop'] as const) {
          const o = args[k];
          if (o && !Object.values(o).some((x) => x !== undefined)) delete cmd[k];
        }
        if (!Object.keys(cmd).length)
          throw new ToolError('E_INVALID', 'Pass at least one of playing, seek, speed, loop, metronome, countIn, trainer.');
        const status = await readAppStatus(root, ctx.now().getTime());
        const sectionIds: string[] = [];
        for (const s of [args.seek?.section, args.loop?.section]) if (s) sectionIds.push(s);
        if (sectionIds.length && status.openSongId) {
          const open = await lib.get(status.openSongId).catch(() => null);
          if (open?.kind === 'json') {
            const known = open.song.sections?.map((x) => x.id) ?? [];
            for (const sec of sectionIds)
              if (!known.includes(sec)) throw new ToolError('E_NOT_FOUND', `The open song has no section "${sec}".`, { sections: known });
          }
        }
        if (status.running && !status.openSongId && !status.practice)
          throw new ToolError('E_NOT_FOUND', `No song is open in ${PRODUCT_NAME}. Call open_song first.`);
        await queuePlayback(root, cmd, ctx.now());
        return ok(
          status.running
            ? `Applying in ${PRODUCT_NAME}.`
            : `Queued. ${PRODUCT_NAME} isn't running; it applies this if started within 10 minutes.`,
          { queued: true, appRunning: status.running, ...cmd },
        );
      }),
  );

  server.registerTool(
    'set_mixer',
    {
      title: `Set ${PRODUCT_NAME} mixer`,
      description:
        "Mute, solo, volume, pan and reverb share of tracks in the open song (name or index from get_app_status), and the song's reverb. " +
        'Per-song app settings, not saved in the song file. Standard engine: synth tracks share one reverb in playback (takes and exports get per-track).',
      inputSchema: z.object({
        tracks: z
          .array(
            z.object({
              track: z.union([z.string(), z.number().int().min(0)]).describe('Track name (case-insensitive) or its index.'),
              mute: z.boolean().optional(),
              solo: z.boolean().optional(),
              volumePercent: z.number().min(0).max(100).optional(),
              pan: z.number().min(-100).max(100).optional().describe('-100 left, 100 right'),
              reverbPercent: z.number().min(0).max(100).optional().describe('default 100'),
            }),
          )
          .max(32)
          .optional(),
        songReverbPercent: z.number().min(0).max(100).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ tracks = [], songReverbPercent }) =>
      guard(log, 'set_mixer', async () => {
        if (!tracks.length && songReverbPercent === undefined) throw new ToolError('E_INVALID', 'Pass tracks and/or songReverbPercent.');
        const status = await readAppStatus(root, ctx.now().getTime());
        const mixer = status.tracks;
        if (!status.running || !mixer?.length)
          throw new ToolError(
            'E_NOT_FOUND',
            `${PRODUCT_NAME} is not running or has no song open, so there are no tracks to mix. Use open_song first.`,
          );
        const changes = tracks.map((t) => {
          const found = mixer.filter((m) =>
            typeof t.track === 'number' ? m.index === t.track : m.name.toLowerCase() === t.track.trim().toLowerCase(),
          );
          if (found.length !== 1)
            throw new ToolError(
              'E_NOT_FOUND',
              found.length ? `Track "${t.track}" is ambiguous; use its index.` : `No track "${t.track}" in the open song.`,
              {
                tracks: mixer.map((m) => ({ index: m.index, name: m.name })),
              },
            );
          if (
            t.mute === undefined &&
            t.solo === undefined &&
            t.volumePercent === undefined &&
            t.pan === undefined &&
            t.reverbPercent === undefined
          )
            throw new ToolError('E_INVALID', `Track "${t.track}": pass mute, solo, volumePercent, pan or reverbPercent.`);
          return {
            index: found[0]!.index,
            ...(t.mute !== undefined ? { mute: t.mute } : {}),
            ...(t.solo !== undefined ? { solo: t.solo } : {}),
            ...(t.volumePercent !== undefined ? { volume: Math.round(t.volumePercent) / 100 } : {}),
            ...(t.pan !== undefined ? { pan: Math.round(t.pan) / 100 } : {}),
            ...(t.reverbPercent !== undefined ? { reverb: Math.round(t.reverbPercent) / 100 } : {}),
          };
        });
        const reverb = songReverbPercent !== undefined ? Math.round(songReverbPercent) / 100 : undefined;
        await queueMixer(root, changes, ctx.now(), reverb);
        return ok(`Applying in ${PRODUCT_NAME}.`, {
          queued: true,
          appRunning: true,
          tracks: changes,
          ...(reverb !== undefined ? { songReverb: reverb } : {}),
        });
      }),
  );

  server.registerTool(
    'list_takes',
    {
      title: 'List recorded takes',
      description:
        "Lists the user's recorded takes of a song, by track: which take is active (plays instead of the synth), each take's name, date, length, timing offset " +
        `and device, and punch-in range. Use it to see what the user has recorded before suggesting practice. It lists metadata only; ${PRODUCT_NAME} does not expose the audio. Defaults to the open song.`,
      inputSchema: z.object({ id: id.optional().describe(`Song id; defaults to the song open in ${PRODUCT_NAME}.`) }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      guard(log, 'list_takes', async () => {
        let songId = args.id;
        if (!songId) {
          songId = (await readAppStatus(root, ctx.now().getTime())).openSongId;
          if (!songId) throw new ToolError('E_INVALID', `No song is open in ${PRODUCT_NAME}. Pass id (from list_songs).`);
        }
        const stored = await lib.get(songId);
        const names = stored.kind === 'json' ? new Map((stored.song.tracks ?? []).map((t) => [t.id, t.name])) : new Map<string, string>();
        const tracks = await listTakes(root, songId, names);
        const total = tracks.reduce((n, t) => n + t.takes.length, 0);
        return ok(
          total
            ? `${total} take${total === 1 ? '' : 's'} on ${tracks.length} track${tracks.length === 1 ? '' : 's'}.`
            : 'No takes recorded for this song.',
          {
            songId,
            tracks,
          },
        );
      }),
  );
}
