-- Takes quotas (D4): a band owner's own recording quota, set by hand (support) when it differs from
-- TAKES_QUOTA_GB (src/accounts/rooms.ts).

CREATE TABLE IF NOT EXISTS quotas (account TEXT PRIMARY KEY, takes_bytes INTEGER NOT NULL);
