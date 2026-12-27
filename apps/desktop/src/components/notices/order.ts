/** The notices there are, the most urgent first: only one is on the screen at a time (docs/07#notices). */
export const NOTICES = [
  /** A take the browser couldn't store, and edits that couldn't be saved. */
  'take',
  'save',
  /** Claude's draft while it is looked at: its line has the way out, and says why it can't be accepted. */
  'review',
  'offline',
  /** This device is shut out. */
  'gone',
  /** Nobody edits the band's songs, or its recordings are full. */
  'readOnly',
  'quota',
  'draft',
  /** In a song: why this user can't edit it. */
  'viewer',
  'update',
  /** The account keeps copies; the songs are only in this browser. */
  'cloud',
  'backup',
  'sounds',
  /** The same on the band's page. Nothing to do about it there, and it never goes: it hides nothing else. */
  'listening',
] as const;
export type NoticeKind = (typeof NOTICES)[number];

export const mostUrgent = (there: Partial<Record<NoticeKind, boolean>>): NoticeKind | null => NOTICES.find((k) => there[k]) ?? null;
