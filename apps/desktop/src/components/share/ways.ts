// What stands in the way of sharing a song with a band, so that its card says it and offers the way on.
import type { App } from '../../app.svelte.ts';
import { hasBands } from '../../account/prices.ts';
import type { SongEntry } from '../../library/library.ts';
import type { SharedSong } from '../../shared/client.ts';

export type BandWay =
  | 'start' // not shared yet
  | 'startOffline'
  | 'demo'
  | 'convert' // an imported file: only songs that can be edited can be shared
  | 'ready'
  | 'offline'
  | 'shutOut'
  | 'viewer'
  | 'lapsed' // the user's own band, and their Bands has ended
  | 'readOnly'; // someone else's

/** The owner's Bands has ended: known from the account, or from the band's room when one of its songs is open. */
export function readOnlyBand(app: App, s: SharedSong): 'lapsed' | 'readOnly' | null {
  const { shared, account } = app;
  const said = shared.readOnly && shared.conn?.shared.room === s.room;
  if (s.role === 'owner') return said || (account.cert !== null && !hasBands(account.bandsUntil)) ? 'lapsed' : null;
  return said ? 'readOnly' : null;
}

export function bandWay(app: App, entry: SongEntry): BandWay {
  if (entry.source === 'builtin') return 'demo';
  if (entry.source !== 'shared') return entry.format !== 'json' ? 'convert' : app.online ? 'start' : 'startOffline';
  const s = app.shared.byId(entry.id);
  if (!s || app.shared.shutOut(s.room)) return 'shutOut';
  if (!app.online || app.shared.outOfReach(s.id)) return 'offline';
  const ended = readOnlyBand(app, s);
  if (ended) return ended;
  return s.role === 'viewer' ? 'viewer' : 'ready';
}
