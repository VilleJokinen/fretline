-- Polar purchases (E3): handled webhook deliveries and who each purchase belongs to
-- (src/billing/billing.ts).

CREATE TABLE IF NOT EXISTS polar_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  outcome TEXT NOT NULL,
  received INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_links (
  purchase TEXT PRIMARY KEY,
  customer TEXT,
  email TEXT
);

CREATE INDEX IF NOT EXISTS purchase_links_email ON purchase_links (email);

CREATE INDEX IF NOT EXISTS purchase_links_customer ON purchase_links (customer);

CREATE INDEX IF NOT EXISTS purchases_account ON purchases (account);
