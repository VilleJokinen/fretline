import type { App } from '../app.svelte.ts';
import type { SongEntry } from '../library/library.ts';
import { keyLabel } from '../shortcuts/shortcuts.ts';
import type { LibraryMenuHost } from './library.ts';

/** The songs' menus wired to the app. Renaming happens where the menu was opened: a row of a list, or the top bar. `home`: the order is that of Home's list. */
export function libraryMenuHost(app: App, startRename: (e: SongEntry) => void, home = false): LibraryMenuHost {
  return {
    key: (a) => keyLabel(app, a),
    songInfo: app.canEditSongs ? (e) => app.openSongWindow('info', e) : undefined,
    tracksAndTuning: app.canEditSongs ? (e) => app.openSongWindow('tracks', e) : undefined,
    editBlocker: (e) => app.whyNotEdit(e),
    historyBlocker: (e) => (e.source === 'shared' ? app.shared.outOfReach(e.id) : undefined),
    startRename,
    removeSong: (e) => app.removeSong(e),
    openShare: app.library.saveBundle ? (e) => app.openShare(e) : undefined,
    openExport: app.library.saveExport ? (e) => app.openExport(e) : undefined,
    makeShared: (e) => app.shared.start(e),
    showHistory:
      app.library.history && app.library.readRevision
        ? async (e) => {
            if (!(await app.goToSong(e))) return;
            await app.shared.settled();
            await app.openHistory();
          }
        : undefined,
    copyOwn: app.library.saveSong ? (e) => app.copySong(e) : undefined,
    copyDemo: app.settings.display.tabEditor
      ? async (e) => {
          if ((await app.goToSong(e)) && app.songData) await app.copyExampleToEdit(e.title, app.songData);
        }
      : undefined,
    editTags: app.library.saveSong ? (e) => (app.tagsEntry = e) : undefined,
    reveal: app.library.reveal ? (e) => app.library.reveal!(e.id) : undefined,
    invite: (e) => app.shared.invite(e.id),
    canInvite: (e) => {
      const s = app.shared.byId(e.id);
      return !!s && app.shared.mayInvite(s);
    },
    copyShared: (e) => app.shared.copy(e.id),
    leave: (e) => app.shared.leave(e.id),
    leaveWords: (e) => {
      const songs = app.shared.roomSize(e.id);
      return app.shared.byId(e.id)?.role === 'owner'
        ? 'Delete it for everyone'
        : songs > 1
          ? `Leave the band (${songs} songs)`
          : 'Leave it';
    },
    settings: () => (app.settingsOpen = true),
    shortcuts: () => (app.helpOpen = true),
    pickFile: () => app.pickFile(),
    backup: app.backup
      ? () => {
          app.settingsPage = 'backup';
          app.settingsOpen = true;
        }
      : undefined,
    newSong: app.settings.display.tabEditor ? () => app.run('newSong') : undefined,
    get sort() {
      return home ? app.settings.library.homeSort : app.settings.library.sort;
    },
    setSort: (s) => (home ? app.updateSettings((st) => (st.library.homeSort = s)) : app.setLibrarySort(s)),
    get showExamples() {
      return app.settings.library.showExamples;
    },
    setShowExamples: (on) => app.updateSettings((st) => (st.library.showExamples = on)),
  };
}
