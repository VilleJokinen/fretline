import type { App } from '../app.svelte.ts';
import { myPart, othersOf, partKind, playPart, showToo, tuningOf } from '../player/parts.ts';
import { focusScore } from '../platform/focus.ts';
import { sectionLabel } from '../player/timeline.ts';
import { keyLabel } from '../shortcuts/shortcuts.ts';
import { partVar } from '../theme/partColor.ts';
import type { Tool } from '../editor/tools.ts';
import type { editMoreMenu } from './edit.ts';
import type { MenuItem } from './menu.ts';
import { editMenu, partMenu, playBarMenu, viewMenu } from './player.ts';

/** The menus of the open song wired to the app. */
export function partItems(app: App): MenuItem[] {
  const song = app.editSong ?? app.songData;
  const others = { bass: othersOf(app.mixer, 'bass', song), drums: othersOf(app.mixer, 'drums', song) };
  const some = (kind: 'bass' | 'drums') => (others[kind].length ? others[kind].some((t) => t.shown) : undefined);
  const main = myPart(app.mixer)?.track.index;
  const set = (p: { mine: Set<number>; shown: Set<number> }) => app.setParts(p.mine, p.shown);
  return partMenu({
    tracks: app.mixer.map((t) => ({
      index: t.index,
      name: t.name,
      kind: partKind(t, song),
      tuning: tuningOf(app.player, t),
      mine: t.mine || t.index === main,
    })),
    too: { bass: some('bass'), drums: some('drums') },
    play: (i) => set(playPart(app.mixer, i)),
    show: (kind, on) => set(showToo(app.mixer, others[kind], on)),
  });
}

export function editItems(app: App): MenuItem[] {
  const song = app.editSong ?? app.songData;
  return editMenu({
    tracks: app.mixer.map((t) => ({
      index: t.index,
      name: song?.tracks[t.index]?.name ?? t.name,
      kind: partKind(t, song),
      tuning: tuningOf(app.player, t),
    })),
    editing: app.editing ? app.editTrack : null,
    last: app.lastEditedTrack,
    blocker: app.editing ? undefined : app.whyNotEdit(),
    copy: !app.editing && (app.current?.source === 'builtin' || (!!app.current && app.current.format !== 'json')),
    edit: (i) => {
      app.setMode('edit', i);
      // On to the score, where the editing keys work.
      focusScore();
    },
    setup: () => void app.openSongWindow('tracks'),
  });
}

/** What More on the editor's toolbar needs. */
export function moreHost(app: App, ...tools: Tool[][]): Parameters<typeof editMoreMenu>[0] {
  const kind = app.editInfo?.drums ? 'drums' : app.editInfo?.keys ? 'keys' : 'strings';
  return {
    tools: tools.map((group) =>
      group.map((t) => ({
        word: t.word,
        keys: t.keys,
        on: t.on,
        off: t.off,
        opens: t.run.kind === 'bendPicker',
        run: () => app.runEdit(t.run),
      })),
    ),
    harmonize: app.settings.display.harmonize && kind === 'strings',
    notes: app.current?.source === 'shared' ? app.shared.openNotes.length : undefined,
    dialog: (dialog) => app.runEditRow({ kind: 'dialog', dialog }),
    showNotes: () => app.shared.showNotes(),
  };
}

export function viewItems(app: App): MenuItem[] {
  return viewMenu({
    // Edit shows the strip where Play has the highway.
    view: app.editing && app.view === 'highway' ? 'horizontal' : app.view,
    editing: app.editing,
    fretboard: app.settings.display.fretboard,
    stringColours: app.settings.display.tabStringColors,
    key: (a) => keyLabel(app, a),
    setView: (v) => app.setView(v),
    toggleFretboard: () => app.run('fretboard'),
    toggleStringColours: () => app.updateSettings((s) => (s.display.tabStringColors = !s.display.tabStringColors)),
  });
}

/** Right-click on a played bar. `track`: the one that was pointed at. */
export function barItems(app: App, bar: number, track?: number): MenuItem[] {
  const tl = app.timeline;
  if (!tl) return [];
  const si = tl.bars[bar]?.sectionIndex ?? -1;
  return playBarMenu({
    bar,
    part: si >= 0 ? { name: sectionLabel(tl, si), color: `var(${partVar(app.partColors[si])})` } : null,
    key: (a) => keyLabel(app, a),
    playFrom: () => {
      app.seekBar(bar);
      if (!app.playing) app.playPause();
    },
    loopBar: () => {
      app.setLoop(bar, bar, true);
      app.seekBar(bar);
    },
    loopPart: () => app.loopSection(si, true),
    startLoop: () => app.setLoopStart(bar),
    endLoop: () => app.setLoopEnd(bar),
    edit: app.settings.display.tabEditor ? () => app.editFrom(bar, track) : undefined,
    editBlocker: app.whyNotEdit(),
    note:
      app.current?.source === 'shared'
        ? () => {
            app.seekBar(bar);
            app.noteHere();
          }
        : undefined,
  });
}
