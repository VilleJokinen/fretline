import type { App } from '../app.svelte.ts';
import type { LibraryMenuHost } from './library.ts';

/** The songs' menus wired to the app. Renaming and "Leave?" happen where the menu was opened: a row of the list, or the top bar. */
export function libraryMenuHost(app: App, local: Pick<LibraryMenuHost, 'startRename' | 'askLeave'>): LibraryMenuHost {
  return {
    ...local,
    open: (e) => app.open(e),
    removeSong: (e) => app.removeSong(e),
    openShare: app.library.saveBundle ? (e) => app.openShare(e) : undefined,
    openExport: app.library.saveExport ? (e) => app.openExport(e) : undefined,
    makeShared: (e) => app.shared.start(e),
    showHistory:
      app.library.history && app.library.readRevision
        ? async (e) => {
            if (app.current?.id !== e.id) await app.open(e);
            if (app.current?.id === e.id) await app.openHistory();
          }
        : undefined,
    copyDemo: app.settings.display.tabEditor
      ? async (e) => {
          if (app.current?.id !== e.id) await app.open(e);
          if (app.current?.id === e.id && app.songData) await app.copyExampleToEdit(e.title, app.songData);
        }
      : undefined,
    editTags: app.library.saveSong ? (e) => (app.tagsEntry = e) : undefined,
    reveal: app.library.reveal ? (e) => app.library.reveal!(e.id) : undefined,
    invite: (e) => app.shared.invite(e.id),
    copyShared: (e) => app.shared.copy(e.id),
    pickFile: () => app.pickFile(),
    backup: app.backup
      ? () => {
          app.settingsPage = 'backup';
          app.settingsOpen = true;
        }
      : undefined,
    newSong: app.settings.display.tabEditor ? () => app.run('newSong') : undefined,
    get sort() {
      return app.settings.library.sort;
    },
    setSort: (s) => app.setLibrarySort(s),
    get showExamples() {
      return app.settings.library.showExamples;
    },
    setShowExamples: (on) => app.updateSettings((st) => (st.library.showExamples = on)),
  };
}
