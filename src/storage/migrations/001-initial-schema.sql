-- Default schema for Stage 2 storage layer.
-- The VSS table is fixed to 1536 dimensions by migration design.
-- If embedding dimensions change, create a new migration.

CREATE TABLE IF NOT EXISTS memory_chunks (
  id TEXT PRIMARY KEY,
  memory_type TEXT NOT NULL CHECK (memory_type IN ('profile', 'project', 'conversation', 'knowledge')),
  tier INTEGER NOT NULL CHECK (tier IN (0, 1, 2)),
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
  last_accessed_at TEXT
);

CREATE TABLE IF NOT EXISTS tier_zero_index (
  id TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  topics TEXT NOT NULL,
  topic_embeddings TEXT NOT NULL,
  token_estimate INTEGER NOT NULL CHECK (token_estimate >= 0),
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_compression_pending
  ON memory_chunks (compression_status, tier, created_at);

CREATE INDEX IF NOT EXISTS idx_tier_one
  ON memory_chunks (tier, updated_at);

CREATE INDEX IF NOT EXISTS idx_decay_score
  ON memory_chunks (decay_score DESC, updated_at);

CREATE INDEX IF NOT EXISTS idx_access_pattern
  ON memory_chunks (access_count DESC, last_accessed_at);

CREATE VIRTUAL TABLE IF NOT EXISTS vss_chunks USING vss0(embedding(1536));
