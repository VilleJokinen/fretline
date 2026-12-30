/**
 * What is in the app's menus. No menu is open on the first screen, so these stay out of the start bundle: they come with the
 * component that draws them (components/ContextMenu.svelte), which gives them to whoever opened it (`MenuBuild` in menu.ts).
 */
export * from './dock.ts';
export * from './edit.ts';
export * from './help.ts';
export * from './library.ts';
export * from './libraryHost.ts';
export * from './player.ts';
export * from './playerHost.ts';
