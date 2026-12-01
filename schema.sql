-- The current document lives in the single meta row; rev goes up by one on every save.
CREATE TABLE IF NOT EXISTS meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  rev INTEGER NOT NULL,
  doc TEXT,
  author TEXT,
  updated_at INTEGER
);
INSERT OR IGNORE INTO meta (id, rev) VALUES (1, 0);

-- History: one row per editing session (saves from the same session within 10 minutes update the same row).
CREATE TABLE IF NOT EXISTS versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rev INTEGER NOT NULL,
  doc TEXT NOT NULL,
  author TEXT,
  note TEXT,
  session TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Failed password attempts, for rate limiting.
CREATE TABLE IF NOT EXISTS login_fail (ip TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS login_fail_ip_ts ON login_fail (ip, ts);
CREATE INDEX IF NOT EXISTS versions_session ON versions (session, id);

-- Updates: one row per content change to one card, arrow, frame or tour step, by one person.
-- before/after hold the item as JSON (before is NULL for a new item, after is NULL for a deleted one).
-- status: open (collecting votes), passed (three in favour, counting the proposer), withdrawn.
CREATE TABLE IF NOT EXISTS updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  action TEXT NOT NULL,
  author TEXT NOT NULL,
  before TEXT,
  after TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  passed_at INTEGER
);
-- A person has at most one open update per item; more edits change that one.
CREATE UNIQUE INDEX IF NOT EXISTS updates_one_open ON updates (author, kind, target) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS updates_recent ON updates (status, updated_at);

-- Votes by people other than the proposer: 1 agrees, -1 disagrees. At most two per update.
CREATE TABLE IF NOT EXISTS votes (
  update_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  vote INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  PRIMARY KEY (update_id, name)
);
