-- Cloud backup of personal songs and their takes (src/backup/backup.ts). The bytes are in R2.

CREATE TABLE IF NOT EXISTS backup_songs (
  account TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT,
  format TEXT NOT NULL,
  file_name TEXT NOT NULL,
  hash TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  deleted INTEGER,
  PRIMARY KEY (account, id)
);

CREATE TABLE IF NOT EXISTS backup_takes (
  account TEXT NOT NULL,
  song TEXT NOT NULL,
  id TEXT NOT NULL,
  meta TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (account, song, id)
);
