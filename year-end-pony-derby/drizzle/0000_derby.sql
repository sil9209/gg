CREATE TABLE rooms (
  id TEXT PRIMARY KEY,
  host TEXT NOT NULL,
  roster TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 0,
  started INTEGER,
  winners TEXT,
  expires INTEGER NOT NULL
);
