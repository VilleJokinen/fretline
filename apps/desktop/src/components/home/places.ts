/** The ways between the places (docs/07#places): beside the page (SideNav), and along the bottom of a phone (phone/BottomNav). */
import type { App, Page } from '../../app.svelte.ts';
import { bandMenu } from '../../menus/band.ts';
import type { MenuItem } from '../../menus/menu.ts';
import type { IconComponent } from '../../ui/Icon.svelte';
import GearSix from '../../ui/icons/GearSix.svelte';
import House from '../../ui/icons/House.svelte';
import MusicNotes from '../../ui/icons/MusicNotes.svelte';
import UsersThree from '../../ui/icons/UsersThree.svelte';

export interface PlaceLink {
  name: string;
  icon: IconComponent;
  go: (app: App) => void;
}
export const PLACES: Record<Exclude<Page, 'band'>, PlaceLink> = {
  home: { name: 'Home', icon: House, go: (app) => app.go('home') },
  songs: { name: 'All songs', icon: MusicNotes, go: (app) => app.showSongs() },
  bands: { name: 'Bands', icon: UsersThree, go: (app) => app.go('bands') },
  settings: { name: 'Settings', icon: GearSix, go: (app) => (app.settingsOpen = true) },
};

/** Start a band, with the song shown large if it can be shared or else the latest that can, or join one. */
export function startOrJoin(app: App): MenuItem[] {
  const can = (e = app.startEntry) => (e?.source === 'imported' && e.format === 'json' ? e : undefined);
  const song = can() ?? app.homeSongs('recent').find((e) => can(e));
  return bandMenu({ makeShared: (e) => app.shared.start(e), join: () => (app.shared.joinOpen = true) }, song);
}
