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
- Claude plugin MCP config: `/Users/thepradeeps/Documents/llm-token-memory-optimization/.claude-plugin/.mcp.json`
- Generic local MCP config: `/Users/thepradeeps/Documents/llm-token-memory-optimization/.mcp.json`

The Claude plugin MCP config resolves server path using `${CLAUDE_PLUGIN_ROOT}` to stay within plugin path constraints.
The repo-level `.mcp.json` uses the concrete built entry so local clients like Codex can launch it without plugin-specific variable expansion.

Separate from the MCP entrypoint, the repo now ships a local read-only dashboard:

- command: `npm run dashboard`
- built entry: `/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/dashboard/server.js`

The repo also now ships a local benchmark harness for regression-style baseline vs pipeline comparisons:

- command: `npm run benchmark`
- built entry: `/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/benchmark/main.js`

Quick local test:

```bash
npm run build
npm run benchmark -- --format json --output benchmarks/reports/local-draft-report.json
```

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
- `memory.log_action`: persist session actions for current work.
- `memory.inspect`: inspect last-pack, trace, graph, convention, weight, and archive state.
- `memory.pack_context`: score, pack, and order a context bundle.
- `memory.evaluate_trace`: persist explicit success/partial/miss feedback for a `traceId`.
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

### Fidelity-gated compression

- Pending chunks are only marked `complete` after compression output passes the fidelity validator.
- Low-fidelity compressions are retried through the normal worker retry path instead of being silently accepted.
- `MEMORY_CONFIG_OVERRIDES.compressionWorker.fidelityThreshold` controls the cutoff.

### Retrieval scoring controls

- Tier-2 ranking now uses real stored chunk embeddings instead of synthetic distance-only vectors.
- The similarity/access mix is configurable through `MEMORY_CONFIG_OVERRIDES.retrieval.scorerWeights`.
- Runtime normalizes the weights, so operators can tune relative preference without worrying about exact sums.

### Batched storage access

- `getByIds(ids)` for Tier-2 candidate loading.
- `recordAccessBatch(ids)` for access updates.
- Avoids retrieval N+1 query/update patterns.

### Targeted queries and aggregates

- `getByMemoryTypeAndTopic(...)`
- `getExistingTopicsByMemoryType(...)`
- `countPendingCompression()`
- `countByMemoryType()`

### Scope-aware storage

- Chunks now carry `global`, `project`, or `session` scope metadata.
- Write-side dedupe uses exact scope matching, so scoped updates do not overwrite broader memories.
- Retrieval uses visible scope matching, so session queries can inherit project/global context without pulling unrelated sessions.
- Tier-0 is still global in this phase; scoped filtering already applies to Tier-1 and Tier-2.

### Phase 1-2 context assembly

- `memory.pack_context` now assembles candidates from four shipped sources: `memory`, `session`, `graph`, and `convention`.
- The packer applies a token budget, source caps, and diversity penalty before ordering the final bundle.
- The packer now records explicit drop reasons for candidates excluded by `budget`, `source_cap`, `diversity`, or `zero_tokens`.
- The orderer keeps the highest-signal items out of the middle third to reduce lost-in-the-middle failures.
- `memory.log_action` feeds the session source so active work can be recovered without re-sending the full transcript.
- The graph source lazily indexes the current project root and caches a file-level dependency graph in SQLite.
- The convention source scans common repo instruction files and injects durable project rules without requiring manual copy/paste.
- `graph` and `convention` context are currently active for `project` and `session` scopes, not `global` scope.
- A new hydrator warms graph state, convention cache, recent session continuity, and hot query embeddings on the first `project` or `session` `memory.pack_context` call.
- A new cost router can expose hybrid routing when both local and cloud backends are present, keeping embeddings local while sending quality-sensitive reasoning operations to cloud.
- `memory.inspect` now exposes eight visibility views: `summary`, `candidates`, `pack`, `traces`, `weights`, `graph`, `conventions`, and `archived`.
- `memory.inspect` retains recent assembly snapshots by `traceId`, so users can inspect candidate selection and pack outcomes after the original `memory.pack_context` call completes.
- Retrieval traces and feedback are now durable in SQLite via `retrieval_traces` and `trace_feedback`.
- `memory.evaluate_trace` records explicit pack outcomes, and the runtime also infers lightweight implicit misses/successes from `memory.log_action`.
- Learned scorer weights are recomputed from persisted trace feedback with a conservative EMA and applied per task type.
- `memory.rebalance` now archives stale zero-access chunks into `archived_chunks` instead of deleting them.
- A local dashboard exposes a question-oriented browser view on top of `memory.stats`, `memory.inspect`, trace history, and session actions.
- The v2 dashboard now organizes visibility by user question: `Knowledge`, `Try It`, `Health`, `Activity`, plus a `Dev View` fallback for the older component-oriented inspector.
- A benchmark runner now consumes the published suite metadata contract and emits JSON-first reports plus Markdown summaries without adding any benchmark-only MCP tool surface.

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
- `memory.stats` payload contract now covers hydration and routing summaries.
- Trace feedback, weight learning, and plugin-build startup are covered by unit/contract tests.
- Plugin packaging and startup smoke test from built output.
- Dashboard HTTP routes and builder logic are covered by unit tests, and built dashboard startup plus static asset packaging are covered by contract smoke tests.

### Deterministic acceptance

- Offline fidelity calibration test is always-on.
- Live calibration remains opt-in (`RUN_LIVE_CALIBRATION=true` + API key).

### Concurrency determinism

- Retrieval parallelism test now uses deferred synchronization instead of wall-clock timing assertions.

## Operational Workflow

1. Ingest memory via `memory.ingest_*`.
2. Record active work with `memory.log_action` as the session evolves.
3. Run `memory.run_compression_once`.
4. Run `memory.rebalance` (`dryRun=true` first if needed).
5. Use `memory.retrieve` for raw tiered retrieval or `memory.pack_context` for prompt-ready assembly.
6. Use `memory.evaluate_trace` when you want to record explicit success/partial/miss feedback for a pack.
7. Monitor `memory.stats` for memory counts, session actions, trace counts, graph counts, hydration status, routing decisions, and cache behavior.
8. Use `memory.inspect` when you need to debug what was packed, why a candidate was selected or dropped, what feedback was stored, what repo context is currently indexed, or what was archived by the rebalancer.
9. Use `npm run dashboard` when you want the same visibility in a local browser view for demos, community support, or debugging.
10. In the browser, use `Knowledge` to inspect repo understanding, `Try It` to dry-run a pack, `Health` to pin/archive/refresh chunks, and `Activity` to inspect recent events.
11. Use `npm run benchmark` when you want a repeatable, isolated regression report comparing `baseline` and `pipeline` behavior against the published benchmark contract.

For a release-style validation pass, use:

```bash
npm run typecheck
npm run build
npm run test:contract
npm run test:unit
npm run benchmark -- --format json --output benchmarks/reports/release-check.json
```

## Security and Privacy Notes

- No API keys embedded in source.
- Provider errors are sanitized at MCP boundary by default.
- Payload output is bounded to reduce accidental data overexposure.
- Use explicit `MEMORY_DB_PATH` to control storage location and access boundaries.
