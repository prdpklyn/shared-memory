CREATE TABLE IF NOT EXISTS archived_chunks (
  id TEXT PRIMARY KEY,
  memory_type TEXT NOT NULL CHECK (memory_type IN ('profile', 'project', 'conversation', 'knowledge')),
  tier INTEGER NOT NULL CHECK (tier IN (0, 1, 2)),
  scope_level TEXT NOT NULL CHECK (scope_level IN ('global', 'project', 'session')),
  project_id TEXT,
  session_id TEXT,
  topic TEXT NOT NULL,
  cluster TEXT NOT NULL CHECK (cluster IN (
    'ARCHITECTURE',
    'WORKFLOWS',
    'TOOLS',
    'PATTERNS',
    'EXAMPLES',
    'REFERENCE',
    'PERSONAL',
    'PROJECTS',
    'DECISIONS'
  )),
  content TEXT NOT NULL,
  raw_char_count INTEGER NOT NULL CHECK (raw_char_count >= 0),
  compressed_content TEXT,
  compressed_char_count INTEGER CHECK (compressed_char_count IS NULL OR compressed_char_count >= 0),
  compression_status TEXT NOT NULL CHECK (compression_status IN ('pending', 'compressing', 'complete', 'retry_wait', 'failed')),
  compression_retries INTEGER NOT NULL DEFAULT 0 CHECK (compression_retries >= 0),
  compression_error TEXT,
  compressed_at TEXT,
  embedding_status TEXT NOT NULL CHECK (embedding_status IN ('pending', 'complete', 'failed')),
  access_count INTEGER NOT NULL DEFAULT 0 CHECK (access_count >= 0),
  decay_score REAL NOT NULL DEFAULT 1.0,
  related TEXT NOT NULL DEFAULT '[]',
  source_ingester TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_accessed_at TEXT,
  archived_at TEXT NOT NULL,
  archive_reason TEXT NOT NULL CHECK (archive_reason IN ('stale_zero_access'))
);

CREATE INDEX IF NOT EXISTS idx_archived_chunks_archived_at
  ON archived_chunks (archived_at DESC);

CREATE INDEX IF NOT EXISTS idx_archived_chunks_memory_type
  ON archived_chunks (memory_type, archived_at DESC);

CREATE INDEX IF NOT EXISTS idx_archived_chunks_scope
  ON archived_chunks (scope_level, project_id, session_id, archived_at DESC);
