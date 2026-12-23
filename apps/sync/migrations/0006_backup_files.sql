-- Which file in R2 holds each backed-up song and take (src/backup/backup.ts).

CREATE TABLE IF NOT EXISTS backup_files (
  key TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  song TEXT NOT NULL,
  take TEXT NOT NULL,
  state INTEGER NOT NULL,
  added INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS backup_files_song ON backup_files (account, song, take);

-- Backed up before this table: one file per song and take, named after it.
INSERT OR IGNORE INTO backup_files (key, account, song, take, state, added)
  SELECT 'backup/' || s.account || '/songs/' || s.id, s.account, s.id, '', 1, s.updated FROM backup_songs s
  WHERE NOT EXISTS (SELECT 1 FROM backup_files f WHERE f.account = s.account AND f.song = s.id AND f.take = '' AND f.state = 1);
INSERT OR IGNORE INTO backup_files (key, account, song, take, state, added)
  SELECT 'backup/' || t.account || '/takes/' || t.song || '/' || t.id || '.wav', t.account, t.song, t.id, 1, t.updated FROM backup_takes t
  WHERE NOT EXISTS (SELECT 1 FROM backup_files f WHERE f.account = t.account AND f.song = t.song AND f.take = t.id AND f.state = 1);
