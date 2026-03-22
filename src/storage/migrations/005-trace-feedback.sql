CREATE TABLE IF NOT EXISTS retrieval_traces (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  project_id TEXT,
  query TEXT NOT NULL,
  task_type TEXT NOT NULL,
  packed_items TEXT NOT NULL,
  packed_files TEXT NOT NULL DEFAULT '[]',
  total_tokens INTEGER NOT NULL,
  retrieval_latency_ms INTEGER,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_retrieval_traces_session
  ON retrieval_traces (session_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_retrieval_traces_project
  ON retrieval_traces (project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS trace_feedback (
  id TEXT PRIMARY KEY,
  trace_id TEXT NOT NULL UNIQUE REFERENCES retrieval_traces(id) ON DELETE CASCADE,
  outcome TEXT NOT NULL,
  missed_files TEXT,
  turns_to_complete INTEGER,
  quality_signal REAL,
  source TEXT NOT NULL DEFAULT 'explicit',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_trace_feedback_created
  ON trace_feedback (created_at DESC);
