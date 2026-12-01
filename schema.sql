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
