import type { SongEntry } from '../library/library.ts';
import type { MenuItem } from './menu.ts';

/** Start or join a band, in the navigation: a menu, and on a phone two lines of the sheet. `song`: the one a new band would start with. */
export function bandMenu(h: { makeShared: (e: SongEntry) => void; join: () => void }, song: SongEntry | undefined): MenuItem[] {
  return [
    {
      kind: 'action',
      icon: 'invite',
      label: song ? `Start a band with ${song.title}` : 'Start a band',
      disabled: song ? undefined : 'write or import a song first',
      run: () => song && h.makeShared(song),
    },
    { kind: 'action', icon: 'link', label: 'Join with a link', run: () => h.join() },
  ];
}
