ALTER TABLE memory_chunks
  ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1));

ALTER TABLE archived_chunks
  ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1));

CREATE INDEX IF NOT EXISTS idx_memory_chunks_pinned
  ON memory_chunks (pinned, decay_score DESC, updated_at DESC);
