/** The notices there are, the most urgent first: only one is on the screen at a time (docs/07#notices). */
export const NOTICES = [
  /** A take the browser couldn't store, and edits that couldn't be saved. */
  'take',
  'save',
  /** Claude's draft while it is looked at: its line has the way out, and says why it can't be accepted. */
  'review',
  'offline',
  /** Nobody edits the band's songs, or this user doesn't. */
  'readOnly',
  'viewer',
  /** This device is shut out, or the band's recordings are full. */
  'gone',
  'quota',
  'draft',
  'update',
  /** The account keeps copies; the songs are only in this browser. */
  'cloud',
  'backup',
  'sounds',
] as const;
export type NoticeKind = (typeof NOTICES)[number];

export const mostUrgent = (there: Partial<Record<NoticeKind, boolean>>): NoticeKind | null => NOTICES.find((k) => there[k]) ?? null;
