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

export interface RuntimeState {
  openSongId: string | null;
  position: { section?: string; bar: number } | null;
  playing: boolean;
  /** The tab editor, while open: the MCP server refuses writes to a song with unsaved edits (E_EDITING). */
  editor: {
    songId: string;
    revision: number;
    dirty: boolean;
    caret: { trackId: string; bar: number; beat: number; string: number } | null;
    /** The selected beats, written bar and rendered beat indices (0-based), both ends inclusive. */
    selection: { trackId: string; from: { bar: number; beat: number }; to: { bar: number; beat: number } } | null;
  } | null;
}

export interface RuntimeBridge extends ClaudeBridge, UpdateBridge {
  report(state: RuntimeState): void;
  /** Calls `fn` with queued commands now and whenever more arrive. */
  onCommands(fn: (opens: OpenCommand[], audio: AudioCommand[]) => void): void;
  /** Calls `fn` with `.fretline` files the OS opened (double-click), now and whenever more arrive. */
  onOpenFiles?(fn: (files: NamedSource[]) => void): void;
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
