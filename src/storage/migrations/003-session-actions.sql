CREATE TABLE IF NOT EXISTS session_actions (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  project_id TEXT,
  action_type TEXT NOT NULL CHECK (action_type IN ('read', 'edit', 'query', 'decision')),
  files TEXT NOT NULL DEFAULT '[]',
  topic TEXT,
  importance REAL NOT NULL DEFAULT 0.5,
  outcome TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_session_actions_session
  ON session_actions (session_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_session_actions_project
  ON session_actions (project_id, session_id, created_at DESC);
