# agent.md — LLM Memory System Implementation Guide

> **Purpose**: This document is the single source of truth for implementing the LLM Memory System. It contains the problem definition, all architectural decisions, and every implementation task organized into gated stages. A coding agent should be able to execute this document top-to-bottom without additional context.

> **Language**: TypeScript (strict mode, ES2022 target)  
> **Runtime**: Node.js 20+  
> **Test Framework**: Vitest  
> **Package Manager**: npm  

---

## TABLE OF CONTENTS

1. [Problem Statement](#1-problem-statement)
2. [Architecture Overview](#2-architecture-overview)
3. [Inviolable Rules](#3-inviolable-rules)
4. [Stage 1: Foundation](#4-stage-1-foundation)
5. [Stage 2: Storage Layer](#5-stage-2-storage-layer)
6. [Stage 3: Compression Engine](#6-stage-3-compression-engine)
7. [Stage 4: Ingestion Adapters](#7-stage-4-ingestion-adapters)
8. [Stage 5: Retrieval Pipeline](#8-stage-5-retrieval-pipeline)
9. [Stage 6: Maintenance & Rebalancing](#9-stage-6-maintenance--rebalancing)
10. [Appendix: Schema, Types, Prompts](#10-appendix)

---

## 1. PROBLEM STATEMENT

### What We're Building

A **token-optimized memory system for LLM applications** that stores, compresses, and retrieves contextual information across conversations. The system reduces LLM API token costs by 4-8x through format optimization (YAML over JSON/prose), tiered retrieval (load only what's needed), and LLM-powered semantic compression.

### Why It Matters

LLM context windows are expensive. Sending a full user profile + conversation history + knowledge base on every API call wastes tokens on:
- **Format overhead**: JSON structural syntax (`{`, `"`, `:`, `}`) consumes tokens without adding semantic value. YAML saves 30-50% on structured data due to BPE tokenizer alignment.
- **Irrelevant context**: Loading all stored memory when only a subset is needed wastes 60-80% of context tokens.
- **Redundant prose**: Natural language descriptions of structured facts are 3-5x more tokens than compressed YAML equivalents.

### What It Is NOT

- Not a vector database (we use sqlite-vss as an embedded component, not as the product)
- Not a RAG framework (retrieval is one pipeline stage, not the whole system)
- Not a conversation history store (conversation summarization is one of four ingestion types)

### Core Invariant

**Every piece of stored memory must be retrievable in fewer tokens than the original, with measured fidelity > 0.8 on a human-calibrated test set.**

---

## 2. ARCHITECTURE OVERVIEW

### Three-Tier Memory Model

```
┌──────────┐   ┌──────────────┐   ┌───────────────────────┐
│ TIER 0   │   │ TIER 1       │   │ TIER 2                │
│ Index    │   │ Working Mem  │   │ Archival              │
│ ~50 tok  │   │ ~500 tok     │   │ Chunks in sqlite-vss  │
│ Always   │   │ Always in    │   │ Retrieved on demand   │
│ loaded   │   │ context      │   │ via semantic search   │
└──────────┘   └──────────────┘   └───────────────────────┘
```

- **Tier 0** (~50 tokens): A topic index that tells the LLM what it knows. Always loaded. Enables the LLM to decide whether to retrieve Tier 2 chunks.
- **Tier 1** (~500 tokens, hard budget): Core user context — role, projects, recent focus. Always in context window. YAML format with abbreviated keys, natural-language values.
- **Tier 2** (unbounded): Detailed knowledge chunks stored with embeddings. Retrieved via vector similarity only when the query matches stored topics.

### Four Memory Types, Four Ingestion Adapters

| Memory Type | Adapter | Update Semantics | Example |
|---|---|---|---|
| User Profile | `ProfileIngester` | Merge (new overwrites old field) | Role change, location move |
| Project Context | `ProjectIngester` | Version/append | Stack change, status update |
| Conversation History | `ConversationSummarizer` | Append → recursive summarize | Last 50 conversations |
| Knowledge Base | `KnowledgeBaseIngester` | Write-once, immutable | OmniStudio patterns, architecture docs |

All four adapters produce the same output type: `MemoryChunk`. The rest of the system is type-uniform.

### Write Path: Write-Through + Async Compression

```
Input → Ingester → MemoryFormatter → MemoryStore.insertRaw(status: 'pending')
                                           │
                                    CompressionWorker (background)
                                    ├── Pick up pending chunks (Tier 1 first)
                                    ├── LLM compress → validate YAML → fidelity check
                                    └── MemoryStore.updateCompressed(status: 'complete')
```

Raw content is stored immediately (zero data loss). Compression happens asynchronously. Retrieval serves whatever is stored — compressed if available, raw if not.

### Read Path: Tier 0 Pre-Filter → Tier 1 → Optional Tier 2

```
Query → EmbeddingCache (LRU hit?) → TierZeroFilter (local dot product)
            │ miss                         │
            Embedding API              Above threshold?
            (parallel with T1 load)        │ yes
                                    VectorIndex.search(sqlite-vss)
                                           │
                                    Return: T0 + T1 + Top-K T2
```

### Maintenance: Weekly Rebalancing

```
Cron → TierRebalancer
       Phase 1 (read-only): score × e^(-λt) on all chunks
       Phase 2 (single SQLite transaction): update tiers + index
       Post-commit: VectorIndex.rebuild() + CompressionWorker picks up promoted chunks
```

### Persistence

- **SQLite** (single file): All chunk metadata, content, status tracking. ACID transactions.
- **sqlite-vss** (extension): Vector embeddings for Tier 2 semantic search. Explicit rebuild after batch writes.
- **YAML export** (on-demand): Human-readable dump for debugging. Not the source of truth.

---

## 3. INVIOLABLE RULES

These rules apply to ALL stages. Violating any of these is a blocking review finding.

### R1: Key Abbreviation Boundary
Abbreviations (`description` → `desc`, `configuration` → `cfg`) apply to **YAML keys only**. Values MUST remain natural language. A value like `"Salesforce Technical Architect"` is NEVER abbreviated to `"SF Tech Arch"`. LLMs generate better responses from natural language input.

### R2: Transactional Tier Mutations
Every SQLite write that changes `tier` column values or updates the `tier_zero_index` table MUST be inside a single `BEGIN TRANSACTION ... COMMIT`. Partial tier updates create index-storage disagreement.

### R3: Rate Limit Pool Pause
When the CompressionWorker receives a 429 response, it MUST pause the **entire** concurrency pool for the `Retry-After` duration. Retrying only the failed request while others continue will also get 429s.

### R4: Vector Index Rebuild
`VectorIndex.rebuild()` MUST be called after: (a) batch ingestion completes, (b) rebalancing commits, (c) weekly maintenance schedule. sqlite-vss does not auto-reindex; stale indexes silently return worse results, not errors.

### R5: Tier 1 Token Budget
Tier 1 total token estimate (sum of all Tier 1 chunk `compressedCharCount / charsPerToken`) has a **hard ceiling** defined in config (default: 500 tokens). Rebalancer enforces this — if promoting a chunk would exceed the budget, it stays in Tier 2.

### R6: Stale Compression Recovery
On CompressionWorker startup, any chunk with `compression_status = 'compressing'` and `updated_at` older than `staleTimeoutMs` (default: 5 minutes) MUST be reset to `'pending'`. This handles worker crashes mid-compression.

### R7: Fidelity Gate
No compression prompt may ship to production until the fidelity validator scores > 0.8 on the human-labeled calibration set (15 test pairs in `test/calibration/`).

### R8: Spec-First Testing
For the `parser/` module (markdown-parser, semantic-clusterer, table-detector): test files MUST be written and committed BEFORE implementation files. Tests define the specification.

### R9: State Machine Enforcement
Chunk `compression_status` transitions MUST go through the state machine. Direct SQL updates to `compression_status` outside the state machine functions are forbidden. Every valid transition is enumerated in `VALID_TRANSITIONS`; any unlisted transition throws.

### R10: No `any` Types
The codebase MUST compile with `strict: true` in tsconfig. No `any` types, no `// @ts-ignore`, no `as any` casts. All data flowing between modules uses defined interfaces.

---

## 4. STAGE 1: FOUNDATION

> **Depends on**: Nothing  
> **Produces**: Types, config, formatter, parser — all pure functions with zero external dependencies  
> **Duration estimate**: 2-3 days  

### 4.1 Project Scaffolding

- [ ] **T-1.1**: Initialize project
  ```
  mkdir llm-memory-system && cd llm-memory-system
  npm init -y
  npm install -D typescript vitest @types/node
  npm install yaml uuid
  ```

- [ ] **T-1.2**: Create `tsconfig.json`
  ```json
  {
    "compilerOptions": {
      "target": "ES2022",
      "module": "NodeNext",
      "moduleResolution": "NodeNext",
      "strict": true,
      "noUncheckedIndexedAccess": true,
      "exactOptionalPropertyTypes": false,
      "outDir": "dist",
      "rootDir": "src",
      "declaration": true,
      "sourceMap": true,
      "esModuleInterop": true,
      "forceConsistentCasingInFileNames": true,
      "skipLibCheck": true
    },
    "include": ["src/**/*"],
    "exclude": ["node_modules", "dist", "test"]
  }
  ```

- [ ] **T-1.3**: Create `vitest.config.ts`
  ```typescript
  import { defineConfig } from 'vitest/config';
  export default defineConfig({
    test: {
      globals: true,
      include: ['test/**/*.test.ts'],
      coverage: {
        provider: 'v8',
        reporter: ['text', 'lcov'],
        thresholds: { statements: 90, branches: 85, functions: 90, lines: 90 }
      }
    }
  });
  ```

- [ ] **T-1.4**: Create directory structure
  ```
  src/core/  src/formatter/  src/parser/  src/ingesters/
  src/compression/  src/storage/  src/retrieval/  src/rebalancer/
  test/unit/formatter/  test/unit/parser/  test/unit/core/
  test/contract/  test/acceptance/  test/calibration/  test/fixtures/
  ```

### 4.2 Core Types

- [ ] **T-1.5**: Create `src/core/types.ts`
  - Define all types exactly as specified in the ADR Types section:
    - `MemoryType` (union: `'profile' | 'project' | 'conversation' | 'knowledge'`)
    - `Tier` (union: `0 | 1 | 2`)
    - `CompressionStatus` (union: `'pending' | 'compressing' | 'complete' | 'retry_wait' | 'failed'`)
    - `EmbeddingStatus` (union: `'pending' | 'complete' | 'failed'`)
    - `SemanticCluster` (union of 9 string literals)
    - `MemoryChunk` interface (all fields as specified)
    - `TierZeroIndex` interface
    - `CompressionTransition` interface with `from`, `to`, `guard?`, `action?`
    - `VALID_TRANSITIONS` const array (5 transitions)
    - `MemoryFormatterFns` interface
    - `TokenCounterConfig` interface
    - `MemoryIngester` interface with `memoryType`, `ingest()`, `updateSemantics`
    - `CompressionWorkerConfig` interface
    - `RetrievalResult` interface
  - **Test**: `test/unit/core/types.test.ts` — verify `VALID_TRANSITIONS` array has no duplicate `from+to` pairs, all `CompressionStatus` values appear in at least one transition as `from` or `to`

- [ ] **T-1.6**: Create `src/core/config.ts`
  - Export `DEFAULT_CONFIG` object containing:
    - `tokenCounter: { model: 'claude-sonnet-4-5', charsPerToken: 3.8, safetyMargin: 0.10 }`
    - `tierBudgets: { tier0MaxTokens: 50, tier1MaxTokens: 500 }`
    - `compressionWorker: { maxConcurrency: 3, rateLimitPauseMs: 60000, maxRetries: 3, staleTimeoutMs: 300000 }`
    - `rebalancer: { decayLambda: 0.1, rebalanceIntervalMs: 604800000 }` (7 days)
    - `vectorIndex: { dimensions: 1536, rebuildAfterBatchSize: 10 }`
    - `embeddingCache: { maxSize: 200, ttlMs: 3600000 }` (1 hour)
    - `yaml: { indent: 2, lineWidth: 120 }`
  - Export `createConfig(overrides: Partial<typeof DEFAULT_CONFIG>)` that deep-merges
  - **Test**: `test/unit/core/config.test.ts` — verify defaults, verify overrides merge correctly, verify nested overrides don't clobber sibling keys

- [ ] **T-1.7**: Create `src/core/token-counter.ts`
  - Export `createTokenCounter(config: TokenCounterConfig)`
  - Returns object with:
    - `estimateTokens(text: string): number` — `Math.ceil(text.length / config.charsPerToken * (1 + config.safetyMargin))`
    - `fitsInBudget(text: string, budgetTokens: number): boolean`
    - `remainingBudget(usedChars: number, budgetTokens: number): number` — returns estimated tokens remaining
  - **Test**: `test/unit/core/token-counter.test.ts`
    - Empty string → 0 tokens
    - Known calibration: "hello world" (11 chars) at 3.8 chars/token with 10% margin → `Math.ceil(11 / 3.8 * 1.1)` = `Math.ceil(3.18)` = 4
    - Budget boundary: text that is exactly at budget, 1 char over, 1 char under
    - Different config values (2.0, 5.0 chars/token)

### 4.3 Formatter Module

- [ ] **T-1.8**: Create `src/formatter/key-dictionary.ts`
  - Export `KEY_ABBREVIATIONS: ReadonlyMap<string, string>` containing mappings:
    ```
    description → desc, configuration → cfg, documentation → docs,
    implementation → impl, specification → spec, repository → repo,
    environment → env, parameter → param, parameters → params,
    argument → arg, arguments → args, function → fn, variable → var,
    directory → dir, database → db, command → cmd, library → lib,
    utilities → utils, utility → util, maximum → max, minimum → min,
    authentication → auth, authorization → authz, development → dev,
    production → prod, temporary → temp, reference → ref, attribute → attr,
    application → app, information → info, properties → props, property → prop
    ```
  - Export `abbreviateKey(key: string): string` — splits on `_`, abbreviates each segment, rejoins with `_`
  - **Test**: `test/unit/formatter/key-dictionary.test.ts`
    - `configuration_settings` → `cfg_settings`
    - `description` → `desc`
    - `unknown_word` → `unknown_word` (passthrough if not in dictionary)
    - `database_configuration` → `db_cfg`
    - Empty string → empty string
    - Already-abbreviated key → unchanged (`desc` → `desc`)

- [ ] **T-1.9**: Create `src/formatter/toon-converter.ts`
  - Export `isUniformArray(data: unknown[]): boolean` — returns true if all elements are objects with identical key sets and all values are primitives (string, number, boolean, null)
  - Export `toTOON(data: Record<string, unknown>[], options?: { cardinality?: boolean }): string`
    - First line: `[key1, key2, key3] (N)` where N is array length (if `cardinality: true`, default true)
    - Subsequent lines: `value1 | value2 | value3`
    - Pipe-delimited, trimmed values
    - Handles: empty arrays → empty string, single-element arrays, values containing `|` (escape to `\|`)
  - Export `fromTOON(toon: string): Record<string, unknown>[]` — inverse parser for round-trip validation
  - **Test**: `test/unit/formatter/toon-converter.test.ts`
    - Round-trip: `fromTOON(toTOON(data))` deep-equals `data` for 5 representative inputs
    - Uniform detection: array of `{a: 1, b: 'x'}` → true; array with missing keys → false; array with nested objects → false; empty array → false
    - Cardinality guard: output contains `(3)` for 3-element array
    - Pipe escaping: value `"a | b"` round-trips correctly
    - Edge: single column, single row, boolean values, null values

- [ ] **T-1.10**: Create `src/formatter/memory-formatter.ts`
  - Import from `key-dictionary.ts` and `toon-converter.ts`
  - Export `abbreviateKeys(obj: Record<string, unknown>): Record<string, unknown>`
    - Recursively walks the object tree
    - Abbreviates every string key using `abbreviateKey()`
    - Does NOT modify values — values pass through unchanged (enforces Rule R1)
    - Handles: nested objects, arrays of objects, arrays of primitives (no key to abbreviate), null values
  - Export `serializeYAML(data: unknown): string`
    - Uses `yaml` package with config: `{ indent: 2, lineWidth: 120, minContentWidth: 80 }`
    - Consistent settings across entire codebase (DRY: this is the ONLY place YAML serialization config lives)
  - Export `formatForStorage(data: Record<string, unknown>): string`
    - Calls `abbreviateKeys()` then `serializeYAML()`
    - Convenience composition
  - **Test**: `test/unit/formatter/memory-formatter.test.ts`
    - `abbreviateKeys` does NOT touch values: `{ description: "a long description" }` → `{ desc: "a long description" }` (key changed, value intact)
    - Nested: `{ configuration: { database_settings: { maximum_connections: 10 } } }` → `{ cfg: { db_settings: { max_connections: 10 } } }`
    - Array values: `{ items: ["description", "configuration"] }` → `{ items: ["description", "configuration"] }` (array STRING values are NOT abbreviations — they're values)
    - `serializeYAML` produces valid YAML that `yaml.parse()` can round-trip
    - `formatForStorage` composes correctly

### 4.4 Parser Module (SPEC-FIRST — write tests BEFORE implementation)

> **Rule R8 applies**: Commit test files before implementation files.

- [ ] **T-1.11**: Write `test/unit/parser/markdown-parser.test.ts` FIRST
  - Define test cases covering:
    - **Normal**: Standard markdown with `#`, `##`, `###` headings → correct nesting
    - **Empty sections**: Heading with no content before next heading → `content: ''`
    - **No headings**: Plain text with no headings → single root section
    - **Headings inside code blocks**: ` ``` ` blocks containing `# Not a heading` → must NOT be parsed as sections
    - **Skipped heading levels**: `# H1` then `### H3` (no H2) → H3 is child of H1
    - **Deeply nested**: 6 levels of headings → correct tree depth
    - **Underline headings**: `Title\n===` and `Title\n---` → treated as H1 and H2 respectively
    - **Unicode in headings**: `## 日本語のタイトル` → correctly parsed
    - **Trailing whitespace**: `## Title   ` → trimmed to `"Title"`
    - **Duplicate headings**: Two sections with same title → both present (not deduplicated)
    - **Content between headings**: Multi-line content with lists, code, paragraphs → all captured in `content`
    - **Empty document**: `""` → empty array

- [ ] **T-1.12**: Write `test/unit/parser/semantic-clusterer.test.ts` FIRST
  - Define test cases covering:
    - **Clear matches**: "Architecture Overview" → `ARCHITECTURE`, "Getting Started" → `WORKFLOWS`, "API Reference" → `TOOLS`
    - **Multi-match priority**: "Architecture Best Practices" matches both `ARCHITECTURE` and `PATTERNS` → define which wins (recommend: first match in priority order, document the priority order)
    - **No match**: "Random Title XYZ" → `REFERENCE` (default fallback)
    - **Case insensitivity**: "ARCHITECTURE", "architecture", "Architecture" → all match `ARCHITECTURE`
    - **Cluster stability**: Same input always produces same cluster (deterministic)
    - **Content-based fallback**: Title doesn't match but content contains "```" (code) → `TOOLS` or `EXAMPLES` depending on priority
    - **Personal content**: "My Projects", "Family", "Investment Portfolio" → `PERSONAL` or `PROJECTS`

- [ ] **T-1.13**: Write `test/unit/parser/table-detector.test.ts` FIRST
  - Define test cases covering:
    - **Markdown table**: Standard `| H1 | H2 |` with separator row → correctly parsed
    - **Key-value pairs**: 3+ lines of `Key: Value` → detected as table with `['Property', 'Value']` headers
    - **Structured bullet list**: Bullets with consistent delimiter → detected and converted
    - **Definition list**: `**Term**: Definition` patterns → detected
    - **Non-uniform data**: Mixed bullet styles, inconsistent delimiters → NOT detected as table
    - **Too few items**: 2 key-value pairs → NOT a table (minimum 3)
    - **Nested content**: Tables inside code blocks → NOT detected
    - **TOON output**: Detected tables produce valid TOON format when data is uniform

- [ ] **T-1.14**: Implement `src/parser/markdown-parser.ts`
  - Export `interface MarkdownSection { title: string; level: number; content: string; subsections: MarkdownSection[] }`
  - Export `parseMarkdownSections(markdown: string): MarkdownSection[]`
  - Export `flattenSections(sections: MarkdownSection[]): MarkdownSection[]` — utility for when flat list is needed
  - Must pass all tests from T-1.11

- [ ] **T-1.15**: Implement `src/parser/semantic-clusterer.ts`
  - Export `clusterSections(sections: MarkdownSection[]): Map<SemanticCluster, MarkdownSection[]>`
  - Export `classifySection(section: MarkdownSection): SemanticCluster`
  - Priority order must be documented in a code comment and tested
  - Must pass all tests from T-1.12

- [ ] **T-1.16**: Implement `src/parser/table-detector.ts`
  - Export `interface DetectedTable { headers: string[]; rows: string[][]; title?: string; source: 'markdown' | 'kv_pairs' | 'bullets' | 'definitions' }`
  - Export `detectTables(content: string): DetectedTable[]`
  - Export `tableToTOON(table: DetectedTable): string` — uses `toon-converter.ts` internally
  - Must pass all tests from T-1.13

### STAGE 1 GATE — Review Checklist

Before proceeding to Stage 2, the following must all be true:

```
[ ] All files compile with `npx tsc --noEmit` (zero errors)
[ ] `npm test` passes (all unit tests green)
[ ] Coverage: statements ≥ 90%, branches ≥ 85%
[ ] No `any` types anywhere in src/ (Rule R10)
[ ] Parser test files were committed BEFORE implementation files (Rule R8 — check git log)
[ ] key-dictionary.ts contains NO value-level abbreviation logic (Rule R1)
[ ] YAML serialization config exists in exactly ONE place: memory-formatter.ts (DRY)
[ ] toon-converter round-trip test passes for all 5 representative inputs
```

**Human review focus**: Parser edge cases (code block headings, skipped levels), clusterer priority order, TOON pipe-escaping edge cases.

---

## 5. STAGE 2: STORAGE LAYER

> **Depends on**: Stage 1 (types, config)  
> **Produces**: SQLite schema, CRUD operations, vector index wrapper, embedding cache  
> **Duration estimate**: 2-3 days  

### 5.1 Dependencies

- [ ] **T-2.1**: Install storage dependencies
  ```
  npm install better-sqlite3 sqlite-vss
  npm install -D @types/better-sqlite3
  ```

### 5.2 Schema & Migrations

- [ ] **T-2.2**: Create `src/storage/migrations/001-initial-schema.sql`
  - Create `memory_chunks` table with all columns as specified in the ADR schema
  - Create `tier_zero_index` table
  - Create all 4 indexes: `idx_compression_pending`, `idx_tier_one`, `idx_decay_score`, `idx_access_pattern`
  - Create sqlite-vss virtual table: `CREATE VIRTUAL TABLE vss_chunks USING vss0(embedding(1536))`
    - Dimension count (1536) must come from config, but SQL migration is static — use 1536 as default, document that changing embedding provider requires a new migration

- [ ] **T-2.3**: Create `src/storage/migrator.ts`
  - Export `runMigrations(db: Database): void`
  - Reads `src/storage/migrations/*.sql` files in alphabetical order
  - Tracks applied migrations in a `_migrations` table
  - Each migration runs in a transaction
  - **Test**: `test/unit/storage/migrator.test.ts` — applies migration to in-memory DB, verify tables exist, verify re-running is idempotent

### 5.3 Memory Store

- [ ] **T-2.4**: Create `src/storage/memory-store.ts`
  - Export `class MemoryStore`
  - Constructor takes `db: Database` (better-sqlite3 instance)
  - Methods:
    - `insertRaw(chunk: Omit<MemoryChunk, 'id' | 'createdAt' | 'updatedAt' | 'compressedAt' | 'compressedContent' | 'compressedCharCount'>): MemoryChunk` — generates UUID, sets defaults, inserts, returns full chunk
    - `updateCompressed(id: string, compressedContent: string, compressedCharCount: number): void` — sets `compression_status = 'complete'`, `compressed_at = now()`
    - `updateCompressionStatus(id: string, status: CompressionStatus, error?: string): void` — state machine validated (must call through state machine, see Rule R9)
    - `incrementRetries(id: string): void` — atomically increments `compression_retries`
    - `getById(id: string): MemoryChunk | null`
    - `getByTier(tier: Tier): MemoryChunk[]`
    - `getPendingCompression(limit: number): MemoryChunk[]` — ordered by `tier ASC, created_at ASC` (Tier 1 priority — Rule R5)
    - `getStaleCompressing(staleTimeoutMs: number): MemoryChunk[]` — chunks stuck in `compressing` longer than timeout (Rule R6)
    - `recordAccess(id: string): void` — increments `access_count`, updates `last_accessed_at`
    - `getAllForRebalancing(): MemoryChunk[]` — returns all chunks with access counts and timestamps
    - `batchUpdateTiers(updates: Array<{ id: string; tier: Tier }>): void` — must be called inside a transaction (Rule R2)
    - `upsertTierZeroIndex(index: TierZeroIndex): void`
    - `getTierZeroIndex(): TierZeroIndex | null`
    - `getByMemoryType(type: MemoryType): MemoryChunk[]`
    - `deleteById(id: string): boolean`
  - All methods that modify `compression_status` must validate against `VALID_TRANSITIONS` (Rule R9)
  - `batchUpdateTiers` asserts it's inside a transaction (check `db.inTransaction`)
  - **Test**: `test/unit/storage/memory-store.test.ts`
    - CRUD: insert → getById → matches
    - Compression status: insert (pending) → update to compressing → update to complete
    - Invalid transition: pending → complete → throws (must go through compressing)
    - Tier query: insert 3 chunks at different tiers → `getByTier(1)` returns only tier 1
    - Pending priority: insert Tier 2 chunk first, then Tier 1 → `getPendingCompression` returns Tier 1 first
    - Access tracking: `recordAccess` increments count, updates timestamp
    - Stale detection: insert chunk, set status to compressing, backdate `updated_at` → `getStaleCompressing` finds it
    - Batch tier update outside transaction → throws
    - `deleteById` for existing → true, for missing → false

### 5.4 Vector Index

- [ ] **T-2.5**: Create `src/storage/vector-index.ts`
  - Export `class VectorIndex`
  - Constructor takes `db: Database` and `config: { dimensions: number; rebuildAfterBatchSize: number }`
  - Methods:
    - `upsert(id: string, embedding: number[]): void` — validates embedding length matches `config.dimensions`
    - `search(queryEmbedding: number[], topK: number): Array<{ id: string; distance: number }>` — sqlite-vss similarity search
    - `remove(id: string): void`
    - `rebuild(): void` — forces index rebuild (Rule R4)
    - `count(): number`
    - `needsRebuild(): boolean` — tracks inserts since last rebuild, returns true if > `rebuildAfterBatchSize`
  - Internal: tracks `insertsSinceRebuild` counter, resets on `rebuild()`
  - **Test**: `test/unit/storage/vector-index.test.ts`
    - Insert + search: insert 3 vectors, search with query close to one → returns that one first
    - Dimension mismatch: insert wrong-length vector → throws
    - Rebuild: insert N vectors, call rebuild, search still works
    - Empty index: search on empty → returns empty array
    - Remove: insert, remove, search → not found

### 5.5 Embedding Cache

- [ ] **T-2.6**: Create `src/storage/embedding-cache.ts`
  - Export `class EmbeddingCache`
  - Constructor takes `config: { maxSize: number; ttlMs: number }`
  - LRU eviction with TTL expiration
  - Methods:
    - `get(text: string): number[] | null` — returns cached embedding or null (expired entries return null and are evicted)
    - `set(text: string, embedding: number[]): void` — stores with timestamp; evicts LRU if at capacity
    - `clear(): void`
    - `size(): number`
    - `hitRate(): { hits: number; misses: number; ratio: number }` — for observability
  - **Test**: `test/unit/storage/embedding-cache.test.ts`
    - Hit: set then get → returns embedding
    - Miss: get without set → null
    - LRU eviction: fill to capacity + 1 → oldest evicted
    - TTL expiration: set, advance time past TTL, get → null
    - Hit rate tracking: 3 hits + 2 misses → ratio 0.6

### STAGE 2 GATE — Review Checklist

```
[ ] All Stage 1 tests still pass (no regressions)
[ ] All Stage 2 tests pass
[ ] SQLite schema creates cleanly on fresh in-memory DB
[ ] Migrator is idempotent (run twice without error)
[ ] `batchUpdateTiers` throws when called outside transaction (Rule R2)
[ ] `updateCompressionStatus` validates against VALID_TRANSITIONS (Rule R9)
[ ] `getPendingCompression` returns Tier 1 before Tier 2 (priority)
[ ] VectorIndex.rebuild() is callable without error after batch inserts (Rule R4)
[ ] No hardcoded embedding dimensions — comes from config
[ ] Coverage: statements ≥ 90%, branches ≥ 85%
```

**Human review focus**: Transaction boundaries, state machine validation in MemoryStore, sqlite-vss configuration, LRU eviction correctness.

**Security audit focus**: SQL injection (all queries must use parameterized statements, never string interpolation). Verify no user input reaches raw SQL.

---

## 6. STAGE 3: COMPRESSION ENGINE

> **Depends on**: Stage 1 (types, formatter) + Stage 2 (storage)  
> **Produces**: State machine, LLM client, fidelity validator, compression worker  
> **Duration estimate**: 3-4 days  

### 6.1 Dependencies

- [ ] **T-3.1**: Install compression dependencies
  ```
  npm install @anthropic-ai/sdk
  ```

### 6.2 State Machine

- [ ] **T-3.2**: Create `src/compression/compression-state-machine.ts`
  - Export `function transition(chunk: MemoryChunk, to: CompressionStatus): CompressionStatus`
    - Finds matching transition in `VALID_TRANSITIONS` where `from === chunk.compressionStatus` and `to === to`
    - If transition has a `guard`, evaluates it — if guard returns false, throws `InvalidTransitionError`
    - If no matching transition exists, throws `InvalidTransitionError`
    - Returns the new status (same as `to` — this is for explicit confirmation)
  - Export `function getValidNextStates(status: CompressionStatus): CompressionStatus[]`
    - Returns all valid `to` states from the given `from` state
  - Export `class InvalidTransitionError extends Error`
    - Contains `from`, `to`, and `reason` fields
  - **Test**: `test/unit/compression/state-machine.test.ts` (Rule R11 — exhaustive)
    - **Every valid transition**: pending→compressing ✓, compressing→complete ✓, compressing→retry_wait (retries<3) ✓, compressing→failed (retries≥3) ✓, retry_wait→pending ✓
    - **Every invalid transition**: pending→complete ✗, pending→failed ✗, pending→retry_wait ✗, complete→anything ✗, failed→anything ✗, retry_wait→compressing ✗, retry_wait→complete ✗, compressing→pending ✗
    - **Guard tests**: compressing→retry_wait with retries=3 → throws (guard fails, should go to failed instead), compressing→failed with retries=2 → throws (guard fails, should go to retry_wait)
    - **`getValidNextStates`**: pending → `['compressing']`, compressing → `['complete', 'retry_wait', 'failed']`, complete → `[]`

### 6.3 LLM Client

- [ ] **T-3.3**: Create `src/compression/llm-client.ts`
  - Export `interface LLMClient` (for testability — mock this interface in unit tests)
    ```typescript
    interface LLMClient {
      compress(content: string, memoryType: MemoryType): Promise<string>;
      generateQuestions(content: string, count: number): Promise<string[]>;
      answerFromContext(question: string, context: string): Promise<string>;
      generateEmbedding(text: string): Promise<number[]>;
    }
    ```
  - Export `class AnthropicLLMClient implements LLMClient`
    - Constructor takes `{ apiKey: string; model?: string }` (default model: `claude-sonnet-4-5-20250929`)
    - `compress()`: Sends compression prompt (see Appendix A.1), parses response as YAML, validates structure. Throws `CompressionError` if response is not valid YAML.
    - `generateQuestions()`: Sends Q&A generation prompt (see Appendix A.2)
    - `answerFromContext()`: Sends answering prompt (see Appendix A.3)
    - `generateEmbedding()`: Calls Anthropic's embedding endpoint (or configurable provider)
    - All methods have timeout (30 seconds) and throw typed errors: `CompressionError`, `RateLimitError` (429), `TimeoutError`, `APIError`
  - **Test**: Uses mock fixtures (Rule R9A Layer 1). Real API tested in acceptance suite only.
  - **Test**: `test/unit/compression/llm-client.test.ts`
    - Mock API responses from `test/fixtures/compression/`
    - Valid response → returns compressed YAML string
    - Invalid YAML response → throws `CompressionError`
    - 429 response → throws `RateLimitError` with `retryAfterMs` field
    - Timeout → throws `TimeoutError`
    - Network error → throws `APIError`

- [ ] **T-3.4**: Create test fixtures in `test/fixtures/compression/`
  - `profile-update-response.yaml` — valid compressed profile
  - `conversation-summary-response.yaml` — valid compressed conversation
  - `knowledge-chunk-response.yaml` — valid compressed knowledge chunk
  - `malformed-response.txt` — prose instead of YAML
  - `truncated-response.yaml` — valid YAML that's missing required structure
  - `empty-response.txt` — empty string

### 6.4 Fidelity Validator

- [ ] **T-3.5**: Create `src/compression/fidelity-validator.ts`
  - Export `class FidelityValidator`
  - Constructor takes `llmClient: LLMClient`
  - Methods:
    - `validate(original: string, compressed: string, questionCount?: number): Promise<FidelityScore>`
      1. Call `llmClient.generateQuestions(original, questionCount ?? 10)`
      2. For each question, call `llmClient.answerFromContext(question, compressed)` → answer_compressed
      3. For each question, call `llmClient.answerFromContext(question, original)` → answer_original
      4. Compare pairs: exact match OR semantic similarity > 0.8 → scored as correct
      5. Return `{ score: correct / total, questions, answers, mismatches }`
    - `validateBatch(pairs: Array<{ original: string; compressed: string }>): Promise<FidelityScore[]>`
  - Export `interface FidelityScore { score: number; questionCount: number; correctCount: number; mismatches: Array<{ question: string; expected: string; actual: string }> }`
  - **Test**: `test/unit/compression/fidelity-validator.test.ts`
    - Mock LLM that returns predictable Q&A → score = 1.0
    - Mock LLM that returns mismatching answers → score < 1.0
    - Empty original → score = 0 (no questions can be generated)
    - Question generation fails → throws, doesn't return misleading score

- [ ] **T-3.6**: Create calibration test set in `test/calibration/`
  - `test/calibration/good-compressions/` — 5 files, each with `original.md` + `compressed.yaml` pair. These are hand-crafted examples of GOOD compression (all facts preserved). Expected fidelity: 0.9-1.0.
  - `test/calibration/bad-compressions/` — 5 files with deliberate information loss (removed constraints, dropped numerical values, omitted relationships). Expected fidelity: 0.3-0.6.
  - `test/calibration/tricky-compressions/` — 3 files where wording is different but facts are identical (paraphrased). Expected fidelity: 0.8-1.0.
  - `test/calibration/fidelity-calibration.test.ts` — runs fidelity validator on all 13 pairs, asserts good > 0.8, bad < 0.7, tricky > 0.75. **This test runs against live LLM (acceptance layer).**

### 6.5 Compression Worker

- [ ] **T-3.7**: Create `src/compression/compression-worker.ts`
  - Export `class CompressionWorker`
  - Constructor takes `{ store: MemoryStore; llmClient: LLMClient; validator: FidelityValidator; vectorIndex: VectorIndex; config: CompressionWorkerConfig }`
  - Methods:
    - `start(): void` — begins polling loop (configurable interval, default 5 seconds)
    - `stop(): Promise<void>` — graceful shutdown, waits for in-flight compressions
    - `processOnce(): Promise<{ processed: number; failed: number }>` — single pass (for testing)
    - `recoverStale(): Promise<number>` — finds and resets stale `compressing` chunks (Rule R6)
  - Internal behavior:
    1. On startup: call `recoverStale()` (Rule R6)
    2. Query `store.getPendingCompression(config.maxConcurrency)` — returns Tier 1 before Tier 2
    3. Process through bounded concurrency pool (max `config.maxConcurrency` parallel)
    4. For each chunk:
       a. Transition to `compressing` (state machine)
       b. Call `llmClient.compress(chunk.rawContent, chunk.memoryType)`
       c. Validate YAML output (parse succeeds, not empty)
       d. Call `store.updateCompressed(chunk.id, compressed, compressed.length)`
       e. Generate embedding: `llmClient.generateEmbedding(compressed)`
       f. `vectorIndex.upsert(chunk.id, embedding)`
       g. Transition to `complete`
    5. On `RateLimitError`: pause ENTIRE pool for `error.retryAfterMs` (Rule R3)
    6. On other errors: transition to `retry_wait` (if retries < max) or `failed` (if retries ≥ max)
    7. After batch: if `vectorIndex.needsRebuild()`, call `vectorIndex.rebuild()` (Rule R4)
  - **Test**: `test/unit/compression/compression-worker.test.ts`
    - Happy path: insert pending chunk → processOnce → chunk is `complete` with compressed content
    - Rate limit: LLM returns 429 → all pending chunks remain pending (pool paused), no chunk transitions to `failed`
    - Retry: LLM throws error → chunk goes to `retry_wait`, retries incremented
    - Max retries: chunk with retries=2 fails → goes to `failed` (not `retry_wait`)
    - Stale recovery: chunk stuck in `compressing` for 6 min → recoverStale resets to `pending`
    - Priority: Tier 1 and Tier 2 pending → Tier 1 processed first
    - Graceful shutdown: `stop()` while processing → waits for in-flight, doesn't start new
    - Vector index: after processing 10+ chunks, rebuild is triggered

### 6.6 Contract Tests

- [ ] **T-3.8**: Create `test/contract/llm-response-schema.test.ts`
  - Test that fixture files in `test/fixtures/compression/` parse as valid YAML
  - Test that valid fixtures have expected structure (keys present, values are strings)
  - Property-based: generate random valid YAML structures → verify parser handles them

- [ ] **T-3.9**: Create `test/contract/malformed-response.test.ts`
  - Test each malformed fixture: prose, truncated, empty → verify error handling path

### STAGE 3 GATE — Review Checklist

```
[ ] All Stage 1 + 2 tests still pass
[ ] All Stage 3 unit tests pass
[ ] State machine exhaustive transition tests: every valid transition tested, every invalid transition tested
[ ] CompressionWorker pauses ENTIRE pool on 429 (Rule R3)
[ ] CompressionWorker calls recoverStale() on startup (Rule R6)
[ ] VectorIndex.rebuild() called after batch processing (Rule R4)
[ ] LLMClient interface is clean — concrete Anthropic implementation is separate
[ ] Calibration test set has 13 hand-crafted pairs (5 good + 5 bad + 3 tricky)
[ ] No API keys in source code (must come from environment variables)
[ ] Coverage: statements ≥ 90%, branches ≥ 85%
```

**Human review focus**: State machine transition completeness, compression prompt quality, fidelity calibration pair quality, worker error handling (especially the pool-level rate limit pause).

**Security audit focus**: API key handling (env vars only, never logged), LLM response sanitization (don't eval/execute LLM output), embedding data never sent to third parties beyond the embedding provider.

---

## 7. STAGE 4: INGESTION ADAPTERS

> **Depends on**: Stage 1 (types, formatter, parser) + Stage 2 (storage) + Stage 3 (compression status)  
> **Produces**: 4 ingestion adapters that each produce MemoryChunk  
> **Duration estimate**: 2-3 days  

### 7.1 Profile Ingester

- [ ] **T-4.1**: Create `src/ingesters/profile-ingester.ts`
  - Export `class ProfileIngester implements MemoryIngester`
  - `memoryType = 'profile'`, `updateSemantics = 'merge'`
  - `ingest(input: ProfileInput): Promise<MemoryChunk>`
    - `ProfileInput: { field: string; value: string }` or `{ fields: Record<string, string> }`
    - Merge semantics: loads existing profile chunks, deep-merges new fields over old, produces single updated chunk
    - If no existing profile → creates new chunk
    - Uses `MemoryFormatter.formatForStorage()` on the merged result
    - Sets `tier = 1` (profile is always Tier 1), `cluster = 'PERSONAL'`
  - **Test**: `test/unit/ingesters/profile-ingester.test.ts`
    - First ingest: no existing data → creates new chunk with all fields
    - Merge: existing `{role: "Engineer"}` + new `{role: "Architect"}` → `{role: "Architect"}` (overwrite)
    - Additive merge: existing `{role: "Eng"}` + new `{location: "Chicago"}` → both fields present
    - Empty input → throws validation error
    - Output chunk has abbreviated keys (Rule R1 — verify key `desc` not value)
    - Output chunk `compressionStatus` = `'pending'`

### 7.2 Project Ingester

- [ ] **T-4.2**: Create `src/ingesters/project-ingester.ts`
  - Export `class ProjectIngester implements MemoryIngester`
  - `memoryType = 'project'`, `updateSemantics = 'append'`
  - `ingest(input: ProjectInput): Promise<MemoryChunk>`
    - `ProjectInput: { projectName: string; update: Record<string, unknown> }`
    - Append semantics: loads existing chunk for this project (matched by `topic`), adds/updates fields
    - If project is new → creates new chunk
    - Sets `cluster = 'PROJECTS'`
    - Initial tier = 2 (rebalancer may promote to 1 based on access patterns)
  - **Test**: `test/unit/ingesters/project-ingester.test.ts`
    - New project → creates chunk with `topic = projectName`
    - Update existing → fields merged, new fields added
    - Multiple projects → separate chunks (not merged into one)
    - Output format is valid YAML with abbreviated keys

### 7.3 Conversation Summarizer

- [ ] **T-4.3**: Create `src/ingesters/conversation-summarizer.ts`
  - Export `class ConversationSummarizer implements MemoryIngester`
  - `memoryType = 'conversation'`, `updateSemantics = 'summarize'`
  - `ingest(input: ConversationInput): Promise<MemoryChunk>`
    - `ConversationInput: { messages: Array<{ role: string; content: string }>; topic?: string }`
    - If topic not provided, extract from first user message (first 50 chars or LLM extraction)
    - Summarize semantics:
      1. Check for existing conversation chunks for this topic
      2. If existing: feed `existing_summary + new_messages` to LLM for recursive summarization (Wang et al. pattern: `Memory_new = LLM(Memory_old + Subsequent_Context)`)
      3. If new: create summary of the conversation
    - Sets `cluster = 'REFERENCE'` (conversations span multiple topics)
    - Initial tier = 2
  - **Test**: `test/unit/ingesters/conversation-summarizer.test.ts`
    - New conversation → creates chunk with summary (mock LLM)
    - Recursive summarization → existing summary + new messages merged (mock LLM)
    - Empty messages array → throws
    - Topic extraction: no explicit topic → extracted from content
    - Output is valid YAML

### 7.4 Knowledge Base Ingester

- [ ] **T-4.4**: Create `src/ingesters/knowledge-base-ingester.ts`
  - Export `class KnowledgeBaseIngester implements MemoryIngester`
  - `memoryType = 'knowledge'`, `updateSemantics = 'immutable'`
  - `ingest(input: KnowledgeBaseInput): Promise<MemoryChunk[]>` (note: returns array — one markdown doc may produce multiple chunks)
    - `KnowledgeBaseInput: { content: string; source?: string; maxChunkChars?: number }`
    - Pipeline:
      1. `markdownParser.parseMarkdownSections(content)` → section tree
      2. `semanticClusterer.clusterSections(sections)` → grouped by cluster
      3. `tableDetector.detectTables(section.content)` → convert tabular content to TOON
      4. `memoryFormatter.formatForStorage(chunk)` → YAML with abbreviated keys
      5. Each cluster group becomes one `MemoryChunk`
    - Immutable: if a chunk with the same `topic` already exists, throws `DuplicateChunkError` (not overwrite)
    - Sets tier = 2 (knowledge is always Tier 2 unless promoted by rebalancer)
  - **Test**: `test/unit/ingesters/knowledge-base-ingester.test.ts`
    - Single-section markdown → 1 chunk
    - Multi-section with different clusters → multiple chunks
    - Duplicate topic → throws `DuplicateChunkError`
    - Tables in content → TOON format in output
    - Empty content → throws
    - Preserves `related` adjacency lists from detected relationships
    - Output chunks have `sourceIngester = 'knowledge-base'`

### STAGE 4 GATE — Review Checklist

```
[ ] All Stage 1-3 tests still pass
[ ] All Stage 4 tests pass
[ ] Each ingester implements MemoryIngester interface (type-checked)
[ ] ProfileIngester merge: verify old field not lost when updating different field
[ ] ConversationSummarizer: recursive summarization chains correctly (existing + new)
[ ] KnowledgeBaseIngester: immutability enforced (duplicate topic throws)
[ ] All adapters call MemoryFormatter (DRY — no inline YAML serialization)
[ ] All adapters set compressionStatus = 'pending' (write-through pattern)
[ ] Coverage: statements ≥ 90%, branches ≥ 85%
```

**Human review focus**: Merge semantics edge cases (what if two fields conflict?), conversation summarization quality, knowledge base chunking boundaries, immutability enforcement.

---

## 8. STAGE 5: RETRIEVAL PIPELINE

> **Depends on**: Stage 2 (storage, vector index, embedding cache) + Stage 3 (LLM client for embeddings)  
> **Produces**: Tier 0 pre-filter, relevance scorer, retrieval pipeline orchestrator  
> **Duration estimate**: 2-3 days  

### 8.1 Tier Zero Filter

- [ ] **T-5.1**: Create `src/retrieval/tier-zero-filter.ts`
  - Export `class TierZeroFilter`
  - Constructor takes `{ store: MemoryStore; embeddingCache: EmbeddingCache; llmClient: LLMClient }`
  - Methods:
    - `shouldQueryTierTwo(queryEmbedding: number[], tierZero: TierZeroIndex, threshold?: number): boolean`
      - Computes cosine similarity between `queryEmbedding` and each topic embedding in `tierZero.topicEmbeddings`
      - Returns `true` if any similarity > `threshold` (default: 0.3)
      - This is a **local** operation — no API calls. Just dot products in memory.
    - `getQueryEmbedding(query: string): Promise<number[]>`
      - Checks `embeddingCache` first
      - On miss: calls `llmClient.generateEmbedding(query)`, stores in cache
      - Returns embedding
    - `cosineSimilarity(a: number[], b: number[]): number` — pure function, exported for testing
  - **Test**: `test/unit/retrieval/tier-zero-filter.test.ts`
    - Cosine similarity: identical vectors → 1.0, orthogonal → 0.0, opposite → -1.0
    - Dimension mismatch → throws
    - Pre-filter: query similar to one topic → true, query unrelated to all topics → false
    - Cache hit: same query twice → only one LLM call (mock tracks call count)
    - Threshold: similarity = 0.29 with threshold 0.3 → false, 0.31 → true

### 8.2 Relevance Scorer

- [ ] **T-5.2**: Create `src/retrieval/relevance-scorer.ts`
  - Export `function scoreChunks(chunks: MemoryChunk[], queryEmbedding: number[], chunkEmbeddings: Map<string, number[]>): ScoredChunk[]`
    - `ScoredChunk: { chunk: MemoryChunk; score: number; embeddingSimilarity: number; accessWeight: number }`
    - Score = `0.7 * embeddingSimilarity + 0.3 * normalizedAccessWeight`
    - `normalizedAccessWeight` = `chunk.decayScore / maxDecayScore` (0 to 1 range)
    - Returns sorted descending by score
  - Export `function topK(scored: ScoredChunk[], k: number, maxTokens: number, tokenCounter: TokenCounter): ScoredChunk[]`
    - Returns top K chunks that fit within `maxTokens` budget
    - Greedy: add highest-scored first, skip any that would exceed remaining budget
  - **Test**: `test/unit/retrieval/relevance-scorer.test.ts`
    - Higher embedding similarity → higher score
    - Access weight tiebreaker: two chunks with same embedding similarity → higher access count wins
    - Token budget: 3 chunks fit but budget only allows 2 → returns 2
    - Empty chunks array → empty result
    - Zero max tokens → empty result

### 8.3 Retrieval Pipeline

- [ ] **T-5.3**: Create `src/retrieval/retrieval-pipeline.ts`
  - Export `class RetrievalPipeline`
  - Constructor takes `{ store: MemoryStore; vectorIndex: VectorIndex; tierZeroFilter: TierZeroFilter; relevanceScorer: typeof scoreChunks; tokenCounter: TokenCounter; config: { tier2TopK: number; tier2MaxTokens: number } }`
  - Methods:
    - `retrieve(query: string): Promise<RetrievalResult>`
      1. Start timer for `retrievalLatencyMs`
      2. **Parallel**: fire `tierZeroFilter.getQueryEmbedding(query)` AND `store.getTierZeroIndex()` AND `store.getByTier(1)` simultaneously
      3. Await all three
      4. Call `tierZeroFilter.shouldQueryTierTwo(embedding, tierZero)`
      5. If yes: `vectorIndex.search(embedding, config.tier2TopK)` → get chunk IDs → `store.getById()` for each → `scoreChunks()` → `topK()`
      6. If no: tier2 = empty array
      7. `store.recordAccess(id)` for every returned Tier 2 chunk
      8. Calculate `totalTokenEstimate` using tokenCounter on all returned content
      9. Return `RetrievalResult`
  - **Test**: `test/unit/retrieval/retrieval-pipeline.test.ts`
    - Full path: query matches topic → returns T0 + T1 + T2 results
    - No match: query unrelated → returns T0 + T1 only, empty T2
    - Access recording: retrieved T2 chunks have `recordAccess` called
    - Token estimate: matches tokenCounter output for returned content
    - Parallel: verify embedding and T1 load happen concurrently (mock with delays, measure total time < sum of individual delays)

### STAGE 5 GATE — Review Checklist

```
[ ] All Stage 1-4 tests still pass
[ ] All Stage 5 tests pass
[ ] TierZeroFilter.cosineSimilarity is mathematically correct (identity, orthogonal, opposite cases)
[ ] Embedding cache prevents duplicate API calls (verified via mock call count)
[ ] Parallel loading: embedding + T1 load overlap (not sequential)
[ ] Token budget enforcement in topK (never exceeds)
[ ] Access tracking: every returned T2 chunk gets recordAccess called
[ ] No Tier 2 search when TierZeroFilter says no (verified)
[ ] Coverage: statements ≥ 90%, branches ≥ 85%
```

**Human review focus**: Cosine similarity correctness, scoring weights (0.7/0.3 split), token budget enforcement edge cases, parallelization correctness.

**Security audit focus**: Embedding cache does not leak across users (if multi-user), query text is not logged at DEBUG level.

---

## 9. STAGE 6: MAINTENANCE & REBALANCING

> **Depends on**: Stage 2 (storage) + Stage 3 (compression worker)  
> **Produces**: Decay function, tier rebalancer  
> **Duration estimate**: 1-2 days  

### 9.1 Decay Function

- [ ] **T-6.1**: Create `src/rebalancer/decay-function.ts`
  - Export `function calculateDecayScore(accessCount: number, lastAccessedAt: string | null, now: Date, lambda: number): number`
    - If never accessed (`lastAccessedAt === null`): return base score of 1.0
    - Time delta = `(now.getTime() - new Date(lastAccessedAt).getTime()) / (1000 * 60 * 60 * 24)` (days)
    - Score = `accessCount * Math.exp(-lambda * timeDelta)`
    - Minimum score: 0.01 (never exactly zero — allows recovery if re-accessed)
  - **Test**: `test/unit/rebalancer/decay-function.test.ts`
    - Recent + high access → high score
    - Old + high access → medium score (decayed)
    - Recent + low access → low score
    - Never accessed → 1.0
    - Very old → approaches 0.01 floor
    - Lambda = 0 → no decay (score = accessCount)
    - Lambda = 1 → fast decay
    - Negative lambda → throws (invalid)

### 9.2 Tier Rebalancer

- [ ] **T-6.2**: Create `src/rebalancer/tier-rebalancer.ts`
  - Export `class TierRebalancer`
  - Constructor takes `{ store: MemoryStore; tokenCounter: TokenCounter; decayLambda: number; tierBudgets: { tier1MaxTokens: number } }`
  - Methods:
    - `rebalance(): Promise<RebalanceResult>`
      - **Phase 1 (read-only)**:
        1. `store.getAllForRebalancing()` → all chunks
        2. Calculate `decayScore` for each using `calculateDecayScore()`
        3. Sort all chunks by `decayScore` descending
        4. Greedily assign Tier 1: take chunks in score order until `tier1MaxTokens` budget is full (Rule R5)
        5. Everything else → Tier 2
        6. Compute diff: which chunks change tier
      - **Phase 2 (single transaction)**:
        7. `db.exec('BEGIN TRANSACTION')`
        8. For each changed chunk: update `decayScore` in DB
        9. `store.batchUpdateTiers(changes)` (Rule R2 — inside transaction)
        10. Rebuild `TierZeroIndex` from new Tier 1 contents
        11. `store.upsertTierZeroIndex(newIndex)`
        12. `db.exec('COMMIT')`
      - **Post-commit**:
        13. Mark promoted chunks (Tier 2 → Tier 1) as `compression_status: 'pending'` (re-compress at higher quality)
        14. `vectorIndex.rebuild()` (Rule R4)
    - `dryRun(): Promise<RebalanceResult>` — Phase 1 only, returns what WOULD change without writing
  - Export `interface RebalanceResult { promotions: number; demotions: number; unchanged: number; newTier1TokenEstimate: number }`
  - **Test**: `test/unit/rebalancer/tier-rebalancer.test.ts`
    - Basic: 10 chunks, budget fits 5 → top 5 by decay score become Tier 1
    - Promotion: Tier 2 chunk with high access → promoted to Tier 1
    - Demotion: Tier 1 chunk with no recent access → demoted to Tier 2
    - Budget enforcement: promoting one more chunk would exceed tier1MaxTokens → stays Tier 2 (Rule R5)
    - Transaction atomicity: mock DB failure mid-transaction → no partial updates (verify via rollback)
    - Promoted chunks get `compression_status: 'pending'`
    - DryRun: returns result but makes no DB changes
    - Empty database: no error, result shows 0 changes

### STAGE 6 GATE — Review Checklist

```
[ ] All Stage 1-5 tests still pass
[ ] All Stage 6 tests pass
[ ] Decay function: never returns 0 (minimum 0.01)
[ ] Rebalancer Phase 2 runs in single transaction (Rule R2)
[ ] Tier 1 budget never exceeded after rebalancing (Rule R5)
[ ] Promoted chunks marked for re-compression (compression_status: 'pending')
[ ] VectorIndex.rebuild() called after rebalancing (Rule R4)
[ ] dryRun() makes no DB changes (verify)
[ ] Coverage: statements ≥ 90%, branches ≥ 85%
```

**Human review focus**: Decay function math, budget enforcement edge (exactly at limit), transaction rollback on failure, re-compression trigger for promoted chunks.

---

## 10. APPENDIX

### A.1 Compression Prompt Template

```
You are a memory compression engine. Compress the following content to minimum tokens while preserving ALL:
- Factual claims and numerical values
- Entity relationships (who/what relates to who/what)
- Constraints and limitations
- Actionable details

Output format: valid YAML with abbreviated keys (desc, cfg, impl, spec, etc.).
Values MUST remain natural language — do not abbreviate values.
If content contains repeated structured data (lists of similar items), use pipe-delimited table format:
  [col1, col2, col3] (N)
  val1 | val2 | val3

Memory type: {memoryType}

Content to compress:
---
{content}
---

Output ONLY valid YAML. No preamble, no explanation, no markdown fences.
```

### A.2 Question Generation Prompt

```
Generate {count} factual questions that test whether the key information in this content has been preserved. Questions should cover:
- Specific facts and numbers
- Relationships between entities
- Constraints and limitations
- Procedures and sequences

Content:
---
{content}
---

Output as a JSON array of strings. No preamble.
```

### A.3 Answer From Context Prompt

```
Answer the following question using ONLY the context provided. If the answer is not in the context, respond with "NOT_FOUND".

Context:
---
{context}
---

Question: {question}

Answer concisely (1-2 sentences max).
```

### A.4 Conversation Summarization Prompt

```
Merge the existing memory summary with the new conversation into a single, updated summary.
Preserve all facts from the existing summary. Add new information from the conversation.
If new information contradicts existing information, keep the newer version.
Output as YAML with abbreviated keys.

Existing summary:
---
{existingSummary}
---

New conversation:
---
{newMessages}
---

Output ONLY valid YAML. No preamble.
```

### A.5 Key Abbreviation Dictionary (Complete)

```
description → desc        configuration → cfg       documentation → docs
implementation → impl     specification → spec      repository → repo
environment → env         parameter → param         parameters → params
argument → arg            arguments → args          function → fn
variable → var            directory → dir           database → db
command → cmd             library → lib             utilities → utils
utility → util            maximum → max             minimum → min
authentication → auth     authorization → authz     development → dev
production → prod         temporary → temp          reference → ref
attribute → attr          application → app         information → info
properties → props        property → prop
```

---

## FULL TEST MATRIX

| Layer | Scope | Runner | Speed | Cost | When to Run |
|---|---|---|---|---|---|
| Unit (Layer 1) | All src/ modules with mocks | `npm test` | <10s | Free | Every commit, CI |
| Contract (Layer 2) | LLM response schema validation | `npm run test:contract` | <30s | Free | Every commit, CI |
| Acceptance (Layer 3) | Live LLM calls, fidelity calibration | `npm run test:acceptance` | ~5min | ~$0.50 | Nightly, pre-release |

---

## DEPENDENCY GRAPH (BUILD ORDER)

```
types.ts ─────────────────┬──→ config.ts ──→ token-counter.ts
                          │
                          ├──→ key-dictionary.ts ──→ toon-converter.ts ──→ memory-formatter.ts
                          │
                          ├──→ markdown-parser.ts ──→ semantic-clusterer.ts ──→ table-detector.ts
                          │
                          ├──→ migrator.ts ──→ memory-store.ts ──→ vector-index.ts
                          │                                    ──→ embedding-cache.ts
                          │
                          ├──→ compression-state-machine.ts ──→ llm-client.ts
                          │                                ──→ fidelity-validator.ts
                          │                                ──→ compression-worker.ts
                          │
                          ├──→ profile-ingester.ts
                          ├──→ project-ingester.ts
                          ├──→ conversation-summarizer.ts
                          ├──→ knowledge-base-ingester.ts
                          │
                          ├──→ tier-zero-filter.ts ──→ relevance-scorer.ts ──→ retrieval-pipeline.ts
                          │
                          └──→ decay-function.ts ──→ tier-rebalancer.ts
```

No circular dependencies. Every module depends only on modules above it in this graph.