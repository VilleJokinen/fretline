/**
 * Windows, menus and panels the first screen doesn't show. They stay out of the start bundle
 * (docs/perf-baseline.md) in three files, which are fetched as soon as the page is quiet after the first
 * paint (Lazy's `soon`), so that opening one shows it at once. For Lazy's `load`.
 */
const windows = () => import('./windows.ts');
const panels = () => import('./panels.ts');
const views = () => import('./views.ts');

export const newSongDialog = () => windows().then((m) => ({ default: m.NewSongDialog }));
export const navSheet = () => windows().then((m) => ({ default: m.NavSheet }));
export const stopRecording = () => windows().then((m) => ({ default: m.StopRecording }));
export const upgradeDialog = () => windows().then((m) => ({ default: m.UpgradeDialog }));
export const waitWindow = () => windows().then((m) => ({ default: m.WaitWindow }));
export const shareDialog = () => windows().then((m) => ({ default: m.ShareDialog }));
export const tagsDialog = () => windows().then((m) => ({ default: m.TagsDialog }));
export const shortcutHelp = () => windows().then((m) => ({ default: m.ShortcutHelp }));
export const commandPalette = () => windows().then((m) => ({ default: m.CommandPalette }));

export const contextMenu = () => panels().then((m) => ({ default: m.ContextMenu }));
export const dockPops = () => panels().then((m) => ({ default: m.DockPops }));
export const phoneMenu = () => panels().then((m) => ({ default: m.PhoneMenu }));
export const sidePanel = () => panels().then((m) => ({ default: m.SidePanel }));
export const fretboard = () => panels().then((m) => ({ default: m.Fretboard }));
export const editDock = () => panels().then((m) => ({ default: m.EditDock }));
export const saveState = () => panels().then((m) => ({ default: m.SaveState }));
export const editToolbar = () => panels().then((m) => ({ default: m.EditToolbar }));
export const editHint = () => panels().then((m) => ({ default: m.EditHint }));
export const notices = () => panels().then((m) => ({ default: m.Notices }));
export const bandPage = () => panels().then((m) => ({ default: m.BandPage }));
export const recordStrip = () => panels().then((m) => ({ default: m.RecordStrip }));

/** Settings, as a page and as a window over a song: fetched when it is opened. */
export const settingsPage = () => import('./settings/Settings.svelte');
export const settingsWindow = () => import('./settings/SettingsWindow.svelte');

export const stageView = () => views().then((m) => ({ default: m.StageView }));
export const highway = () => views().then((m) => ({ default: m.Highway }));

/** Tracks, with its toolbar, its panel and the recording window: fetched when it is opened. */
const tracks = () => import('./tracks/TracksScreen.ts');
export const tracksView = () => tracks().then((m) => ({ default: m.Tracks }));
export const tracksToolbar = () => tracks().then((m) => ({ default: m.Toolbar }));
export const tracksPanel = () => tracks().then((m) => ({ default: m.TracksPanel }));
export const tracksPanelHead = () => tracks().then((m) => ({ default: m.PanelHead }));
export const cantRecord = () => tracks().then((m) => ({ default: m.CantRecord }));
export const recordingWindow = () => tracks().then((m) => ({ default: m.RecordingWindow }));
