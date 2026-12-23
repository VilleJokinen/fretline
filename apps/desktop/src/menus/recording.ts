import type { InstrumentName } from '@fretline/song-core';
import { TONE_GROUPS, toneOfProgram } from '../player/tones.ts';
import type { MenuItem } from './menu.ts';

/** What the take menu needs from the record panel and session (small, so tests can fake it). */
export interface TakeMenuHost {
  /** True while recording or saving: choosing, nudging and deleting wait. */
  busy: boolean;
  exporting: boolean;
  alignBlocker: string | null;
  aligning: boolean;
  transcribeEnabled: boolean;
  transcribeBlocker: string | null;
  isDrums: boolean;
  canReveal: boolean;
  /** Folder of the last export, if any. */
  exportedTo: string | null;
  defaultOffset: number;
  offsetRange: readonly [number, number];
  choose(takeId: string | null): void;
  startRename(takeId: string): void;
  nudge(takeId: string, offsetMs: number): void;
  autoAlign(takeId: string): void;
  transcribe(takeId: string): void;
  useOffsetAsDefault(takeId: string): void;
  exportTake(takeId: string): void;
  showExport(): void;
  remove(takeId: string): void;
}

export interface TakeInfo {
  id: string;
  name: string;
  offsetMs: number;
  active: boolean;
  /** Shared with the band: deleting it takes it from everyone. */
  everyone?: boolean;
}

export function takeMenu(h: TakeMenuHost, t: TakeInfo): MenuItem[] {
  const busy = h.busy ? 'Not while recording.' : undefined;
  const items: MenuItem[] = [
    { kind: 'action', label: 'Make active', run: () => h.choose(t.id), disabled: t.active ? 'Already the active take.' : busy },
    { kind: 'action', label: 'Rename…', run: () => h.startRename(t.id) },
    { kind: 'separator' },
    {
      kind: 'action',
      label: 'Nudge earlier 1 ms',
      run: () => h.nudge(t.id, t.offsetMs - 1),
      disabled: t.offsetMs <= h.offsetRange[0] ? 'At the earliest offset.' : undefined,
    },
    {
      kind: 'action',
      label: 'Nudge later 1 ms',
      run: () => h.nudge(t.id, t.offsetMs + 1),
      disabled: t.offsetMs >= h.offsetRange[1] ? 'At the latest offset.' : undefined,
    },
    { kind: 'action', label: h.aligning ? 'Aligning…' : 'Auto-align', run: () => h.autoAlign(t.id), disabled: h.alignBlocker ?? undefined },
  ];
  if (t.offsetMs !== h.defaultOffset)
    items.push({ kind: 'action', label: 'Use offset for new takes', run: () => h.useOffsetAsDefault(t.id) });
  if (h.transcribeEnabled && !h.isDrums) {
    items.push({ kind: 'action', label: 'Transcribe to tab', run: () => h.transcribe(t.id), disabled: h.transcribeBlocker ?? undefined });
  }
  items.push(
    { kind: 'separator' },
    { kind: 'action', label: 'Export as WAV', run: () => h.exportTake(t.id), disabled: h.exporting ? 'An export is running.' : busy },
  );
  if (h.canReveal && h.exportedTo) items.push({ kind: 'action', label: 'Show export folder', run: () => h.showExport() });
  // A shared take goes for the whole band with no Undo: a second step asks (the menu's Back row backs out).
  const remove: MenuItem = {
    kind: 'action',
    label: t.everyone ? 'Delete for everyone' : 'Delete take',
    run: () => h.remove(t.id),
    disabled: busy,
  };
  items.push({ kind: 'separator' }, t.everyone ? { kind: 'submenu', label: 'Delete take…', items: [remove] } : remove);
  return items;
}

/** The "Synth (no take)" row. */
export function synthRowMenu(h: Pick<TakeMenuHost, 'busy' | 'choose'>, active: boolean): MenuItem[] {
  return [
    {
      kind: 'action',
      label: 'Use the synth part',
      run: () => h.choose(null),
      disabled: active ? 'Already using the synth part.' : h.busy ? 'Not while recording.' : undefined,
    },
  ];
}

export interface TrackMenuHost {
  /** Position of the track in the mixer. */
  index: number;
  name: string;
  mute: boolean;
  solo: boolean;
  mine: boolean;
  shown: boolean;
  isPercussion: boolean;
  program: number;
  pan: number;
  /** Shortcut hints for the first eight tracks. */
  soloKey?: string;
  muteKey?: string;
  toggleSolo(): void;
  toggleMute(): void;
  toggleMine(): void;
  toggleShown(): void;
  setTone(tone: InstrumentName): void;
  centrePan(): void;
  /** Present only when the song editor is enabled. */
  openTrackSetup?: () => void;
}

export function trackMenu(h: TrackMenuHost): MenuItem[] {
  const items: MenuItem[] = [
    { kind: 'check', label: 'Solo', checked: h.solo, run: h.toggleSolo },
    { kind: 'check', label: 'Mute', checked: h.mute, run: h.toggleMute },
    { kind: 'check', label: 'My part', checked: h.mine, run: h.toggleMine },
    { kind: 'check', label: 'Show in score', checked: h.shown, run: h.toggleShown },
  ];
  if (h.soloKey) (items[0] as { label: string }).label = `Solo (${h.soloKey})`;
  if (h.muteKey) (items[1] as { label: string }).label = `Mute (${h.muteKey})`;
  if (!h.isPercussion) {
    const current = toneOfProgram(h.program);
    items.push(
      { kind: 'separator' },
      {
        kind: 'submenu',
        label: 'Sound',
        items: TONE_GROUPS.map((g): MenuItem => ({
          kind: 'submenu',
          label: g.label,
          items: g.tones.map((tone): MenuItem => ({
            kind: 'check',
            label: tone.label,
            checked: current === tone.name,
            run: () => h.setTone(tone.name),
          })),
        })),
      },
    );
  }
  items.push({ kind: 'action', label: 'Centre pan', run: h.centrePan, disabled: Math.abs(h.pan) < 0.025 ? 'Already centred.' : undefined });
  if (h.openTrackSetup)
    items.push({ kind: 'separator' }, { kind: 'action', label: 'Tracks: tuning, capo, remove…', run: h.openTrackSetup });
  return items;
}
