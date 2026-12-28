/** Context menu model (docs/23): plain data plus the pure helpers the component and tests share. */
import type { ViewMode } from '../settings/settings.ts';

/** Makes a menu's items when it is drawn: what is in the menus is loaded with the component that draws them (menus/all.ts). */
export type MenuBuild = (menus: typeof import('./all.ts')) => MenuItem[];

/** The icons a menu can use (menus/icons.ts has the drawings, so that this stays plain data). */
export type MenuIcon =
  | 'add'
  | 'article'
  | 'backup'
  | 'bass'
  | 'copy'
  | 'cut'
  | 'dead'
  | 'delete'
  | 'down'
  | 'drums'
  | 'duplicate'
  | 'edit'
  | 'export'
  | 'eye'
  | 'eyeOff'
  | 'folder'
  | 'fretboard'
  | 'guitar'
  | 'history'
  | 'import'
  | 'info'
  | 'invite'
  | 'keyboard'
  | 'keys'
  | 'leave'
  | 'length'
  | 'link'
  | 'loop'
  | 'loopEnd'
  | 'loopStart'
  | 'mixer'
  | 'mute'
  | 'note'
  | 'notes'
  | 'offset'
  | 'palette'
  | 'pan'
  | 'paste'
  | 'pause'
  | 'play'
  | 'progress'
  | 'rename'
  | 'rest'
  | 'select'
  | 'settings'
  | 'share'
  | 'showToo'
  | 'sliders'
  | 'solo'
  | 'sort'
  | 'sound'
  | 'spark'
  | 'star'
  | 'tab'
  | 'tag'
  | 'tempo'
  | 'trainer'
  | 'transpose'
  | 'up'
  | 'waveform';

interface Row {
  label: string;
  /** Every line of a group has one, or none has. */
  icon?: MenuIcon;
  /** Small text at the end of the row: a tuning, "last edited". */
  note?: string;
}
interface Runs {
  run: () => void;
  /** Its key as `bindingLabel` writes it. */
  shortcut?: string;
  /** Reason it can't run now; the item stays focusable. */
  disabled?: string;
}

export type MenuItem =
  | ({ kind: 'action'; /** Delete, remove, leave. */ danger?: boolean } & Row & Runs)
  | ({
      kind: 'check';
      checked: boolean;
      /** `one`: one of a few. `switch`: drawn as a switch, and the menu stays open. Otherwise a tick. */
      as?: 'one' | 'switch';
      /** Drawn as a tile with a picture of this view; tiles next to each other share a line. */
      tile?: ViewMode;
    } & Row &
      Runs)
  | ({ kind: 'submenu'; items: MenuItem[]; danger?: boolean } & Row)
  /** What the lines under it are about. `part`: a part of the song after it, on its colour. */
  | { kind: 'heading'; label: string; part?: { name: string; color: string } }
  | { kind: 'separator' };

export type Focusable = Exclude<MenuItem, { kind: 'separator' | 'heading' }>;
export const isFocusable = (i: MenuItem): i is Focusable => i.kind !== 'separator' && i.kind !== 'heading';

/** Drop leading, trailing and doubled separators (groups that came out empty leave them behind). */
export function tidy(items: MenuItem[]): MenuItem[] {
  const out: MenuItem[] = [];
  for (const i of items) {
    if (i.kind === 'separator' && (out.length === 0 || out[out.length - 1]!.kind === 'separator')) continue;
    out.push(i);
  }
  while (out.length && out[out.length - 1]!.kind === 'separator') out.pop();
  return out;
}

/** Next focusable index from `from` in direction `dir`, wrapping. `from` -1 starts at the edge. */
export function step(items: MenuItem[], from: number, dir: 1 | -1): number {
  const n = items.length;
  if (!items.some(isFocusable)) return -1;
  let i = from;
  for (let k = 0; k < n; k++) {
    i = from < 0 && k === 0 ? (dir === 1 ? 0 : n - 1) : (i + dir + n) % n;
    if (isFocusable(items[i]!)) return i;
  }
  return -1;
}

/** Typeahead: the next focusable item after `from` whose label starts with `prefix`. */
export function typeahead(items: MenuItem[], from: number, prefix: string): number {
  const p = prefix.toLowerCase();
  const n = items.length;
  // A single repeated letter cycles through the items that start with it.
  const start = prefix.length === 1 ? from + 1 : from;
  for (let k = 0; k < n; k++) {
    const i = (start + k + n) % n;
    const it = items[i]!;
    if (isFocusable(it) && it.label.toLowerCase().startsWith(p)) return i;
  }
  return -1;
}

/** Keep a w×h menu opened at (x, y) inside the viewport, flipping to the other side of the point when it would overflow. */
export function clampPosition(x: number, y: number, w: number, h: number, vw: number, vh: number, margin = 4) {
  let left = x + w + margin > vw ? x - w : x;
  let top = y + h + margin > vh ? y - h : y;
  left = Math.max(margin, Math.min(left, vw - w - margin));
  top = Math.max(margin, Math.min(top, vh - h - margin));
  return { left, top };
}

export type Box = { left: number; top: number; right: number; bottom: number };

/** Where a w×h menu goes that hangs from a button: under it from its left edge, over it or from its right edge where there is no room. */
export function hangFrom(box: Box, w: number, h: number, vw: number, vh: number, margin = 4, gap = 6) {
  const left = box.left + w + margin > vw ? box.right - w : box.left;
  const top = box.bottom + gap + h + margin > vh ? box.top - gap - h : box.bottom + gap;
  return { left: Math.max(margin, Math.min(left, vw - w - margin)), top: Math.max(margin, Math.min(top, vh - h - margin)) };
}

/** Targets that keep the browser's own menu (cut/copy/paste, spell-check). */
export function keepsNativeMenu(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') {
    const t = (el as HTMLInputElement).type;
    return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'image', 'color'].includes(t);
  }
  return false;
}

/** The key that opens a menu from the keyboard: Menu / ContextMenu, or Shift+F10. */
export const isMenuKey = (e: { key: string; shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }) =>
  e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey);
