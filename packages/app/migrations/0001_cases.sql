CREATE TABLE cases (
  id TEXT PRIMARY KEY,
  company TEXT NOT NULL,
  support_address TEXT NOT NULL,
  problem TEXT NOT NULL,
  facts TEXT NOT NULL,
  address TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL,
  created_at TEXT NOT NULL
);
