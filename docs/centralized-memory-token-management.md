# Centralized Memory & Token Management

This project provides a centralized memory + token management layer that multiple LLM tooling clients can share through one MCP server.

## Objectives

- One persistent memory store across multiple LLM tools.
- Consistent token budgeting and retrieval behavior.
- Deterministic fallback operation without external API keys.
- Plugin-friendly packaging for Claude Code and MCP-compatible clients.

## Architecture

1. Ingestion adapters normalize source data into canonical `memory_chunks`.
2. Compression worker can compress pending chunks and generate embeddings.
3. Retrieval pipeline serves Tier-0/Tier-1/Tier-2 memory with token budgeting.
4. Rebalancer maintains Tier allocation based on decay + budget constraints.
5. MCP layer exposes typed tools with output/error safety policies.

Core runtime composition lives in:

- `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/mcp/runtime.ts`

MCP tool boundary lives in:

- `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/mcp/server.ts`

## Plugin Packaging

- Plugin manifest: `/Users/thepradeeps/Documents/llm-token-memory-optimization/.claude-plugin/plugin.json`
- Plugin MCP config: `/Users/thepradeeps/Documents/llm-token-memory-optimization/.mcp.json`

The plugin MCP config resolves server path using `${CLAUDE_PLUGIN_ROOT}` to stay within plugin path constraints.

## Data Path Strategy

DB path resolution order:

1. `MEMORY_DB_PATH` (explicit override)
2. If plugin context (`CLAUDE_PLUGIN_ROOT` set):
   - `~/.claude/plugins/data/llm-token-memory-optimization/memory.sqlite`
3. Fallback:
   - `./data/memory.sqlite` (current working directory)

Implementation:

- `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/mcp/main.ts`

## Shared Multi-LLM Deployment Pattern

To centralize memory for multiple tools, configure each tool’s MCP server to use the same `MEMORY_DB_PATH`.

Recommended shared path:

- `/Users/thepradeeps/.llm-central-memory/memory.sqlite`

This allows Codex, Claude Code, OpenCode, and any MCP client to operate on the same memory corpus and token policies.

For Ollama-backed local inference, set:

- `MEMORY_LLM_PROVIDER=ollama`
- `OLLAMA_BASE_URL=http://127.0.0.1:11434`
- `OLLAMA_MODEL=gpt-oss:20`
- `OLLAMA_EMBEDDING_MODEL` (optional, defaults to `nomic-embed-text`)

## Tool Surface

- `memory.ingest_profile`: merge profile fields.
- `memory.ingest_project`: append/merge project state by topic.
- `memory.ingest_conversation`: summarize conversation updates.
- `memory.ingest_knowledge`: immutable markdown ingestion + clustering.
- `memory.run_compression_once`: bounded compression pass execution.
- `memory.rebalance`: dry-run or apply tier balancing.
- `memory.retrieve`: token-aware retrieval.
- `memory.stats`: lightweight runtime counts/health summary.

## Boundary Policies

### Error policy

- Typed runtime error codes at MCP boundary.
- Sanitized messages by default.
- Optional debug details via `MEMORY_MCP_DEBUG_ERRORS=true`.

Error implementation:

- `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/mcp/errors.ts`

### Output policy

- Payload size cap (`MEMORY_MCP_MAX_JSON_CHARS`).
- Max per-tier chunk result count (`MEMORY_MCP_MAX_CHUNK_RESULTS`).
- Tier-0 and chunk preview limits.
- Automatic truncation envelope when limits are exceeded.

Output policy implementation:

- `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/mcp/policy.ts`

## Performance/Scalability Features

### Batched storage access

- `getByIds(ids)` for Tier-2 candidate loading.
- `recordAccessBatch(ids)` for access updates.
- Avoids retrieval N+1 query/update patterns.

### Targeted queries and aggregates

- `getByMemoryTypeAndTopic(...)`
- `getExistingTopicsByMemoryType(...)`
- `countPendingCompression()`
- `countByMemoryType()`

### Serialized heavy operations

- Compression passes and rebalance runs are queued to avoid overlapping heavy operations.

### Embedding cache normalization

- Query cache keys normalized (trim/lower/space-collapse) for improved dedupe/hit rate.

## Quality and Safety Refactors

- DRY helper for ingester write defaults and replacement flow:
  - `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/ingesters/write-helpers.ts`
- Rebalancer no longer casts into store internals; uses explicit store transaction APIs.

## Test Strategy

### Contract tests

- MCP tool contract (registration + errors + bounded retrieval payloads).
- Plugin packaging and startup smoke test from built output.

### Deterministic acceptance

- Offline fidelity calibration test is always-on.
- Live calibration remains opt-in (`RUN_LIVE_CALIBRATION=true` + API key).

### Concurrency determinism

- Retrieval parallelism test now uses deferred synchronization instead of wall-clock timing assertions.

## Operational Workflow

1. Ingest memory via `memory.ingest_*`.
2. Run `memory.run_compression_once`.
3. Run `memory.rebalance` (`dryRun=true` first if needed).
4. Use `memory.retrieve` for context assembly.
5. Monitor `memory.stats` for counts/cache behavior.

## Security and Privacy Notes

- No API keys embedded in source.
- Provider errors are sanitized at MCP boundary by default.
- Payload output is bounded to reduce accidental data overexposure.
- Use explicit `MEMORY_DB_PATH` to control storage location and access boundaries.
