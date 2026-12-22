-- Accounts (docs/28): accounts, their sessions, sign-in codes, rate counters and purchases.
-- Migrations use IF NOT EXISTS because the Worker also creates its tables on first use
-- (src/accounts/db.ts); a database the Worker touched before migrating still migrates cleanly.
-- test/migrations.test.ts checks that these files give exactly the schema the code creates.

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created INTEGER NOT NULL,
  pro INTEGER NOT NULL DEFAULT 0,
  bands_until INTEGER,
  ent_version INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  hash TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  created INTEGER NOT NULL,
  last_used INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account);

CREATE TABLE IF NOT EXISTS codes (
  email TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  purpose TEXT NOT NULL,
  expires INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS rate (
  k TEXT NOT NULL,
  win INTEGER NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (k, win)
);

CREATE TABLE IF NOT EXISTS purchases (
  id TEXT PRIMARY KEY,
  account TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  product TEXT NOT NULL,
  status TEXT NOT NULL,
  period_end INTEGER,
  updated INTEGER NOT NULL
);
