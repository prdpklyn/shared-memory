ALTER TABLE memory_chunks
  ADD COLUMN scope_level TEXT NOT NULL DEFAULT 'global'
  CHECK (scope_level IN ('global', 'project', 'session'));

ALTER TABLE memory_chunks
  ADD COLUMN project_id TEXT;

ALTER TABLE memory_chunks
  ADD COLUMN session_id TEXT;

CREATE INDEX IF NOT EXISTS idx_memory_scope
  ON memory_chunks (scope_level, project_id, session_id, memory_type, topic, tier);
