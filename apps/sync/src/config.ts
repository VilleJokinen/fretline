// Limits a server operator can change in wrangler.jsonc `vars` (README.md, "Quotas"). Read the
// same way by the Worker and by each room's Durable Object, so both apply the same numbers.

export interface SyncVars {
  /** Recordings a band may keep, in GB (decimal): all rooms its owner owns together. */
  TAKES_QUOTA_GB?: string;
  /** People in one room. At most 32. */
  MEMBERS_PER_ROOM?: string;
  /** Rooms (shared songs) one account may own. */
  ROOMS_PER_OWNER?: string;
  /** Days of edit history each song keeps (docs/22#sync-history-undo-autosave). */
  HISTORY_DAYS?: string;
}

export interface SyncConfig {
  takesQuotaBytes: number;
  membersPerRoom: number;
  roomsPerOwner: number;
  historyMs: number;
}

export const DEFAULTS = {
  takesQuotaGb: 10,
  membersPerRoom: 16,
  roomsPerOwner: 100,
  historyDays: 90,
} as const;

/** Hard ceilings no setting goes past. */
export const CEILINGS = { membersPerRoom: 32, takesQuotaGb: 1000, historyDays: 3650 } as const;

const DAY = 86_400_000;

function num(v: string | undefined, fallback: number, min: number, max: number): number {
  const n = v === undefined || v.trim() === '' ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function configFrom(vars: SyncVars = {}): SyncConfig {
  return {
    takesQuotaBytes: Math.round(num(vars.TAKES_QUOTA_GB, DEFAULTS.takesQuotaGb, 0, CEILINGS.takesQuotaGb) * 1e9),
    membersPerRoom: Math.floor(num(vars.MEMBERS_PER_ROOM, DEFAULTS.membersPerRoom, 2, CEILINGS.membersPerRoom)),
    roomsPerOwner: Math.floor(num(vars.ROOMS_PER_OWNER, DEFAULTS.roomsPerOwner, 1, 100_000)),
    historyMs: num(vars.HISTORY_DAYS, DEFAULTS.historyDays, 1, CEILINGS.historyDays) * DAY,
  };
}

/** "10 GB", "2.5 GB", "500 MB", "2 kB": how quotas are named in messages. */
export function sizeText(bytes: number): string {
  if (bytes >= 1e9) return `${Number((bytes / 1e9).toFixed(1))} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} kB`;
}
