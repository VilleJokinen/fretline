// The sync protocol between Fretline and its sync server (apps/sync, docs/22). JSON messages
// over one WebSocket per room; the HTTP calls around it are in apps/sync/README.md.

import type { Batch, Sequenced } from './doc.ts';
import type { Json } from './keys.ts';

/** Bumped when the keyed model or its repair changes; older clients may view but not edit. */
export const LIVE_PROTOCOL = 1;

/** What the server takes in one batch. The app checks it before sending: a longer message has no answer that names its batch. */
export const BATCH_LIMITS = {
  ops: 50_000,
  /** Length of the ops as JSON. */
  json: 4_000_000,
} as const;

/** Why a batch over a size limit is refused, for "An edit didn’t go through: …". */
export const BATCH_TOO_BIG = 'It changes too much at once. Make the change in smaller parts, a few sections or one track at a time.';

export type Role = 'owner' | 'editor' | 'viewer';

export interface Member {
  /** Profile id. */
  id: string;
  name: string;
  color: string;
  role: Role;
}

/** Where someone is working, shown as their caret. Null when they left the song or Edit mode. */
export interface Presence {
  barId: string;
  trackId: string;
  /** Start of the caret's beat in the bar, in units. */
  unit: number;
  string: number;
  /** Which written repeat of the bar (0 = the first), when it is written more than once. */
  occurrence?: number;
  /** Selection end, when there is one. */
  to?: { barId: string; unit: number };
}

/** A recorded take in a shared song (docs/22#takes): its audio lives on the server, fetched on demand. */
export interface TakeInfo {
  id: string;
  /** Track id the take belongs to. */
  track: string;
  /** Member who recorded it (only they, or the owner, change or delete it). */
  by: string;
  name: string;
  /** Song time (ms) of the first sample, and the recorder's nudge. */
  startMs: number;
  offsetMs: number;
  durationMs: number;
  /** Size of the audio file (WAV). */
  bytes: number;
  /** When it was uploaded (ms since 1970). */
  at: number;
  /** Punch-in takes: the written bars replaced and the take they started from. */
  punch?: { from: number; to: number; base: string };
}

/** A note pinned to a bar (and track) of a shared song (docs/22#notes), shown to everyone. */
export interface NoteInfo {
  id: string;
  /** Bar id it is pinned to, and the track when it is about one part. */
  bar: string;
  track?: string;
  text: string;
  /** Member who wrote it (only they edit the text; they or the owner delete it). */
  by: string;
  /** Written by that member's Claude. */
  agent?: 'claude';
  /** Written, and last edited (ms since 1970). */
  at: number;
  edited?: number;
  /** Resolved notes stay listed but are hidden from the tab. Anyone can resolve or reopen. */
  resolved?: { by: string; at: number };
}

/** A note as a client sends it: a new one (new id) or a change to one (text and/or resolved). */
export interface NoteEdit {
  id: string;
  bar?: string;
  track?: string;
  text?: string;
  resolved?: boolean;
  agent?: 'claude';
}

export type ClientMsg =
  /** First message: authenticates with the device key; `have` = songs to follow → last seq seen (0 = none). */
  | { t: 'hello'; key: string; protocol: number; have: Record<string, number> }
  /** Follow one more song: batches after `have` (or a snapshot) follow. */
  | { t: 'open'; song: string; have: number }
  | { t: 'close'; song: string }
  /**
   * An edit. `after` = the id of the edit this client made before it, while that one is unconfirmed: a
   * server that doesn't have it (dropped by the rate limit) drops this one too, answering `error` 'rate'.
   */
  | { t: 'ops'; song: string; batch: Batch; after?: string }
  | { t: 'presence'; song: string; at: Presence | null }
  /** Add or change a note (docs/22#notes). */
  | { t: 'note'; song: string; note: NoteEdit }
  | { t: 'noteDelete'; song: string; id: string }
  | { t: 'ping' };

export type ServerMsg =
  | {
      t: 'welcome';
      you: Member;
      members: Member[];
      online: string[];
      songs: { id: string; seq: number }[];
      canEdit: boolean;
      /** The room's owner has no Bands: nobody edits until they renew (docs/29 §7). */
      readOnly?: boolean;
    }
  /** All keys of a song at `seq`; batches after it follow. */
  | { t: 'snapshot'; song: string; seq: number; keys: Record<string, Json> }
  | { t: 'batch'; song: string; b: Sequenced }
  /** A batch the server refused (role, size, protocol): the client drops it from pending and resyncs. */
  | { t: 'reject'; song: string; id: string; reason: string }
  | { t: 'presence'; song: string; member: string; at: Presence | null }
  /** The song's takes (sent after catch-up and whenever one is added, changed or deleted). */
  | { t: 'takes'; song: string; takes: TakeInfo[] }
  /** The song's notes (sent after catch-up and whenever one is added, changed or deleted). */
  | { t: 'notes'; song: string; notes: NoteInfo[] }
  /** A note change the server refused (permission, size). */
  | { t: 'noteError'; song: string; id: string; message: string }
  | { t: 'members'; members: Member[]; online: string[] }
  /** The song was added to or removed from the room. */
  | { t: 'song'; id: string; removed?: boolean }
  | { t: 'error'; code: 'auth' | 'protocol' | 'rate' | 'size' | 'gone'; message: string }
  | { t: 'pong' };
