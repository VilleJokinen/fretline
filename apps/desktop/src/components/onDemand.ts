/**
 * Windows, menus and panels the first screen doesn't show. They stay out of the start bundle
 * (docs/perf-baseline.md) in two files, which are fetched as soon as the page is quiet after the first
 * paint (Lazy's `soon`), so that opening one shows it at once. For Lazy's `load`.
 */
const windows = () => import('./windows.ts');
const panels = () => import('./panels.ts');

export const welcomeDialog = () => windows().then((m) => ({ default: m.WelcomeDialog }));
export const newSongDialog = () => windows().then((m) => ({ default: m.NewSongDialog }));
export const navSheet = () => windows().then((m) => ({ default: m.NavSheet }));
export const stopRecording = () => windows().then((m) => ({ default: m.StopRecording }));
export const upgradeDialog = () => windows().then((m) => ({ default: m.UpgradeDialog }));
export const shareDialog = () => windows().then((m) => ({ default: m.ShareDialog }));
export const tagsDialog = () => windows().then((m) => ({ default: m.TagsDialog }));
export const shortcutHelp = () => windows().then((m) => ({ default: m.ShortcutHelp }));
export const commandPalette = () => windows().then((m) => ({ default: m.CommandPalette }));
export const updateBanner = () => windows().then((m) => ({ default: m.UpdateBanner }));

export const contextMenu = () => panels().then((m) => ({ default: m.ContextMenu }));
export const editMenu = () => panels().then((m) => ({ default: m.EditMenu }));
export const phoneMenu = () => panels().then((m) => ({ default: m.PhoneMenu }));
export const mixPanel = () => panels().then((m) => ({ default: m.MixPanel }));
export const bandPanel = () => panels().then((m) => ({ default: m.BandPanel }));
export const fretboard = () => panels().then((m) => ({ default: m.Fretboard }));
export const editToolbar = () => panels().then((m) => ({ default: m.EditToolbar }));
export const editHint = () => panels().then((m) => ({ default: m.EditHint }));
export const draftStrip = () => panels().then((m) => ({ default: m.DraftStrip }));
export const sharedBanner = () => panels().then((m) => ({ default: m.SharedBanner }));
export const recordStrip = () => panels().then((m) => ({ default: m.RecordStrip }));
export const unsavedTake = () => panels().then((m) => ({ default: m.UnsavedTake }));
