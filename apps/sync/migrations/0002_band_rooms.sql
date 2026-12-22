-- Band rooms on accounts (docs/29): the index of rooms and their members (src/accounts/rooms.ts).

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  owner TEXT,
  created INTEGER NOT NULL,
  legacy INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS rooms_owner ON rooms (owner);

CREATE TABLE IF NOT EXISTS room_members (
  room TEXT NOT NULL,
  account TEXT NOT NULL,
  member TEXT NOT NULL,
  role TEXT NOT NULL,
  PRIMARY KEY (room, account)
);

CREATE INDEX IF NOT EXISTS room_members_account ON room_members (account);

CREATE TABLE IF NOT EXISTS server_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
