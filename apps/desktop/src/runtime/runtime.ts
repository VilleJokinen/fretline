/**
 * App side of the MCP runtime contract (docs/09): what goes into the heartbeat,
 * and how an `open` command from the MCP server maps onto the played timeline.
 * Pure, so it can be unit tested; the Tauri bridge lives in platform/tauri.ts.
 */
import type { NamedSource } from '../library/bundle.ts';
import type { Timeline } from '../player/timeline.ts';
import type { ClaudeBridge } from './connect.ts';
import type { UpdateBridge } from './updates.ts';

export interface OpenCommand {
  songId: string;
  /** Section id (Song JSON) or section name (imports). */
  section?: string;
  /** 1-based bar within the section, or within the song without a section. */
  bar?: number;
  loop?: boolean;
  speed?: number;
}

/** `audio` command: Claude changing the sound settings (set_sound). */
export interface AudioCommand {
  reverb?: number;
  /** `default` or a file name in soundfonts/. */
  soundFont?: string;
}

/** `playback` command: Claude driving the transport and practice tools (control_playback). */
export interface PlaybackCommand {
  playing?: boolean;
  /** Where to jump: bar `bar` (1-based) of `section`'s first pass, or of the song without a section. */
  seek?: { section?: string; bar?: number };
  /** Playback speed, 0.25–2 (1 = 100 %). */
  speed?: number;
  /**
   * The loop range and/or whether looping is on. A range is a `section` (its first pass, narrowed by
   * `fromBar`/`toBar` counted within it) or `fromBar`/`toBar` song bars (1-based, played order).
   */
  loop?: { enabled?: boolean; section?: string; fromBar?: number; toBar?: number };
  metronome?: boolean;
  countIn?: boolean;
  /** Start or stop the speed trainer (needs a loop turned on). */
  trainer?: boolean;
}

/**
 * `mixer` command: mute, solo, volume (0–1), pan (−1…1) and reverb send (0–1) of tracks, by the
 * `index` the heartbeat lists, and/or the song's reverb (0–1).
 */
export interface MixerCommand {
  tracks: { index: number; mute?: boolean; solo?: boolean; volume?: number; pan?: number; reverb?: number }[];
  reverb?: number;
}

/** `sharedEdit` command: Claude's edit of a shared song. `base` is the song Claude read, `song` its new version (both unvalidated Song JSON). */
export interface SharedEditCommand {
  songId: string;
  base: unknown;
  song: unknown;
  /** Set by the MCP server: the app reports the edit's outcome under this id (`claudeEdits`). */
  editId?: string;
}

/** `sharedNote` command: Claude adds a note to a written bar (1-based) of the open shared song, or resolves one by id. */
export type SharedNoteCommand = { songId: string } & ({ bar: number; track?: string; text: string } | { resolve: string });

export type ControlCommand =
  | ({ cmd: 'playback' } & PlaybackCommand)
  | ({ cmd: 'mixer' } & MixerCommand)
  | ({ cmd: 'sharedEdit' } & SharedEditCommand)
  | ({ cmd: 'sharedNote' } & SharedNoteCommand);

/** Practice state in the heartbeat; bars are 1-based, in played order. */
export interface PracticeReport {
  speed: number;
  loop: { firstBar: number; lastBar: number; enabled: boolean } | null;
  metronome: boolean;
  countIn: boolean;
  /** Speed trainer running, with the speed it is at. */
  trainer: { speed: number } | null;
}

export interface TrackReport {
  index: number;
  name: string;
  mute: boolean;
  solo: boolean;
  volume: number;
  /** −1 (left) … 1 (right). */
  pan: number;
  /** Reverb send 0–1. */
  reverb: number;
  percussion?: boolean;
}

export interface RuntimeState {
  openSongId: string | null;
  position: { section?: string; bar: number } | null;
  playing: boolean;
  practice: PracticeReport | null;
  tracks: TrackReport[] | null;
  /** The open song's reverb 0–1 (its own, or the Settings default). */
  reverb: number | null;
  /** Which top-bar tab is open (docs/27): Play, Edit (the tab editor) or Tracks (audio). */
  mode: 'play' | 'edit' | 'tracks';
  /** The tab editor, while open: the MCP server refuses writes to a song with unsaved edits (E_EDITING). */
  editor: {
    songId: string;
    revision: number;
    dirty: boolean;
    caret: { trackId: string; bar: number; beat: number; string: number } | null;
    /** The selected beats, written bar and rendered beat indices (0-based), both ends inclusive. */
    selection: { trackId: string; from: { bar: number; beat: number }; to: { bar: number; beat: number } } | null;
  } | null;
  /** Whether Pro features are locked (docs/31), so the MCP server's stats tool matches the app. */
  plan: { gated: boolean; pro: boolean };
}

export interface RuntimeBridge extends ClaudeBridge, UpdateBridge {
  /** The app was opened with a song: a file, or a program asked for it before the start. */
  readonly opensSong?: boolean;
  report(state: RuntimeState): void;
  /** Calls `fn` with queued commands now and whenever more arrive. */
  onCommands(fn: (opens: OpenCommand[], audio: AudioCommand[], control: ControlCommand[]) => void): void;
  /** Calls `fn` with `.fretline` files the OS opened (double-click), now and whenever more arrive. */
  onOpenFiles?(fn: (files: NamedSource[]) => void): void;
  /** Writes `runtime/shared/<id>.json` for the MCP server (docs/09); `id` is a shared song id. */
  sharedWrite?(id: string, text: string): Promise<void>;
  /** Removes every `runtime/shared/*.json`. */
  sharedClear?(): Promise<void>;
}

/** Song JSON section ids and names, in authored order. Null for imports. */
export type SectionRefs = { id: string; name: string }[] | null;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

export function parseOpenCommand(v: unknown): OpenCommand | null {
  if (typeof v !== 'object' || v === null) return null;
  const c = v as Record<string, unknown>;
  if (c.cmd !== 'open' || typeof c.songId !== 'string') return null;
  const out: OpenCommand = { songId: c.songId };
  if (typeof c.section === 'string') out.section = c.section;
  const bar = num(c.bar);
  if (bar !== undefined && bar >= 1) out.bar = Math.floor(bar);
  if (typeof c.loop === 'boolean') out.loop = c.loop;
  const speed = num(c.speed);
  if (speed !== undefined) out.speed = speed;
  return out;
}

export function parseAudioCommand(v: unknown): AudioCommand | null {
  if (typeof v !== 'object' || v === null) return null;
  const c = v as Record<string, unknown>;
  if (c.cmd !== 'audio') return null;
  const out: AudioCommand = {};
  const reverb = num(c.reverb);
  if (reverb !== undefined && reverb >= 0 && reverb <= 1) out.reverb = reverb;
  if (typeof c.soundFont === 'string' && c.soundFont) out.soundFont = c.soundFont;
  return out.reverb !== undefined || out.soundFont !== undefined ? out : null;
}

const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined);

/** `playback` and `mixer` commands, in queue order; anything invalid is null. */
export function parseControlCommand(v: unknown): ControlCommand | null {
  if (typeof v !== 'object' || v === null) return null;
  const c = v as Record<string, unknown>;
  if (c.cmd === 'mixer') {
    if (c.tracks !== undefined && !Array.isArray(c.tracks)) return null;
    const tracks: MixerCommand['tracks'] = [];
    for (const t of (c.tracks ?? []) as unknown[]) {
      if (typeof t !== 'object' || t === null) continue;
      const r = t as Record<string, unknown>;
      const index = num(r.index);
      if (index === undefined || index < 0 || !Number.isInteger(index)) continue;
      const out: MixerCommand['tracks'][number] = { index };
      const mute = bool(r.mute);
      const solo = bool(r.solo);
      const volume = num(r.volume);
      const pan = num(r.pan);
      const reverb = num(r.reverb);
      if (mute !== undefined) out.mute = mute;
      if (solo !== undefined) out.solo = solo;
      if (volume !== undefined && volume >= 0 && volume <= 1) out.volume = volume;
      if (pan !== undefined && pan >= -1 && pan <= 1) out.pan = pan;
      if (reverb !== undefined && reverb >= 0 && reverb <= 1) out.reverb = reverb;
      if (Object.keys(out).length > 1) tracks.push(out);
    }
    const reverb = num(c.reverb);
    const songReverb = reverb !== undefined && reverb >= 0 && reverb <= 1 ? reverb : undefined;
    if (!tracks.length && songReverb === undefined) return null;
    return { cmd: 'mixer', tracks, ...(songReverb !== undefined ? { reverb: songReverb } : {}) };
  }
  if (c.cmd === 'sharedEdit') {
    const isObj = (x: unknown) => typeof x === 'object' && x !== null;
    if (typeof c.songId !== 'string' || !c.songId.startsWith('shared-') || !isObj(c.base) || !isObj(c.song)) return null;
    const out: { cmd: 'sharedEdit' } & SharedEditCommand = { cmd: 'sharedEdit', songId: c.songId, base: c.base, song: c.song };
    if (typeof c.editId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(c.editId)) out.editId = c.editId;
    return out;
  }
  if (c.cmd === 'sharedNote') {
    if (typeof c.songId !== 'string' || !c.songId.startsWith('shared-')) return null;
    if (typeof c.resolve === 'string' && c.resolve) return { cmd: 'sharedNote', songId: c.songId, resolve: c.resolve };
    const bar = num(c.bar);
    if (bar === undefined || !Number.isInteger(bar) || bar < 1 || typeof c.text !== 'string' || !c.text.trim()) return null;
    const out: { cmd: 'sharedNote'; songId: string; bar: number; track?: string; text: string } = {
      cmd: 'sharedNote',
      songId: c.songId,
      bar,
      text: c.text,
    };
    if (typeof c.track === 'string' && c.track) out.track = c.track;
    return out;
  }
  if (c.cmd !== 'playback') return null;
  const out: PlaybackCommand = {};
  for (const k of ['playing', 'metronome', 'countIn', 'trainer'] as const) {
    const b = bool(c[k]);
    if (b !== undefined) out[k] = b;
  }
  const speed = num(c.speed);
  if (speed !== undefined && speed >= 0.25 && speed <= 2) out.speed = speed;
  const bar1 = (x: unknown) => {
    const n = num(x);
    return n !== undefined && n >= 1 ? Math.floor(n) : undefined;
  };
  if (typeof c.seek === 'object' && c.seek !== null) {
    const s = c.seek as Record<string, unknown>;
    const seek: NonNullable<PlaybackCommand['seek']> = {};
    if (typeof s.section === 'string') seek.section = s.section;
    const bar = bar1(s.bar);
    if (bar !== undefined) seek.bar = bar;
    if (seek.section !== undefined || seek.bar !== undefined) out.seek = seek;
  }
  if (typeof c.loop === 'object' && c.loop !== null) {
    const l = c.loop as Record<string, unknown>;
    const loop: NonNullable<PlaybackCommand['loop']> = {};
    const enabled = bool(l.enabled);
    if (enabled !== undefined) loop.enabled = enabled;
    if (typeof l.section === 'string') loop.section = l.section;
    const from = bar1(l.fromBar);
    const to = bar1(l.toBar);
    if (from !== undefined) loop.fromBar = from;
    if (to !== undefined) loop.toBar = to;
    if (Object.keys(loop).length) out.loop = loop;
  }
  return Object.keys(out).length ? { cmd: 'playback', ...out } : null;
}

/** Played bar range (0-based, inclusive) a `loop` spec selects, or null when it names no range or a section that doesn't exist. */
export function loopRange(tl: Timeline, sections: SectionRefs, spec: NonNullable<PlaybackCommand['loop']>): [number, number] | null {
  const last = tl.bars.length - 1;
  if (last < 0) return null;
  const clampBar = (n: number) => Math.min(Math.max(n, 0), last);
  if (spec.section !== undefined) {
    const sec = tl.sections[sectionIndexFor(tl, sections, spec.section)];
    if (!sec) return null;
    const end = sec.firstBar + sec.repeatBars - 1;
    const from = clampBar(Math.min(sec.firstBar + (spec.fromBar ?? 1) - 1, end));
    const to = clampBar(Math.min(sec.firstBar + (spec.toBar ?? sec.repeatBars) - 1, end));
    return [Math.min(from, to), Math.max(from, to)];
  }
  if (spec.fromBar === undefined && spec.toBar === undefined) return null;
  const from = clampBar((spec.fromBar ?? 1) - 1);
  const to = clampBar((spec.toBar ?? spec.fromBar ?? 1) - 1);
  return [Math.min(from, to), Math.max(from, to)];
}

/** Played section index for a section id or name, or -1. */
export function sectionIndexFor(tl: Timeline, sections: SectionRefs, key: string): number {
  const name = sections?.find((s) => s.id === key)?.name ?? key;
  return tl.sections.findIndex((s) => s.name === name);
}

export interface OpenTarget {
  /** Played bar index to seek to. */
  bar: number;
  /** Played bar range to loop, inclusive. */
  loop: [number, number] | null;
}

/**
 * Where an open command lands. With a section: its first pass, bar `bar` of it,
 * looping that pass. Without: song bar `bar`, looping the whole song.
 */
export function openTarget(tl: Timeline, sections: SectionRefs, cmd: OpenCommand): OpenTarget | null {
  const last = tl.bars.length - 1;
  if (last < 0) return null;
  const within = (cmd.bar ?? 1) - 1;
  if (cmd.section) {
    const sec = tl.sections[sectionIndexFor(tl, sections, cmd.section)];
    if (!sec) return null;
    const passEnd = sec.firstBar + sec.repeatBars - 1;
    return { bar: Math.min(sec.firstBar + within, passEnd), loop: cmd.loop ? [sec.firstBar, passEnd] : null };
  }
  return { bar: Math.min(within, last), loop: cmd.loop ? [0, last] : null };
}

/** Heartbeat position: section id (or name) and 1-based bar within the section pass. */
export function positionOf(tl: Timeline, sections: SectionRefs, barIndex: number): RuntimeState['position'] {
  const bar = tl.bars[barIndex];
  if (!bar) return null;
  const sec = tl.sections[bar.sectionIndex];
  if (!sec) return { bar: barIndex + 1 };
  const id = sections?.find((s) => s.name === sec.name)?.id ?? sec.name;
  return { section: id, bar: ((barIndex - sec.firstBar) % sec.repeatBars) + 1 };
}
