# MCP Integration

This repository now exposes a plugin-ready MCP server for centralized memory and token management.

## Runtime Entry

- Built server entry: `/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js`
- Run built server: `npm run mcp`
- Dev run (build + run): `npm run mcp:dev`
- Local dashboard entry: `/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/dashboard/server.js`
- Run local dashboard: `npm run dashboard`

## Plugin Files

- Plugin manifest: `/Users/thepradeeps/Documents/llm-token-memory-optimization/.claude-plugin/plugin.json`
- Claude plugin MCP config: `/Users/thepradeeps/Documents/llm-token-memory-optimization/.claude-plugin/.mcp.json`
- Generic local MCP config: `/Users/thepradeeps/Documents/llm-token-memory-optimization/.mcp.json`

## Exposed Tools

- `memory.ingest_profile`
- `memory.ingest_project`
- `memory.ingest_conversation`
- `memory.ingest_knowledge`
- `memory.log_action`
- `memory.inspect`
- `memory.pack_context`
- `memory.evaluate_trace`
- `memory.run_compression_once`
- `memory.rebalance`
- `memory.retrieve`
- `memory.stats`

## Environment Variables

- `MEMORY_DB_PATH` (optional): shared SQLite path for centralized memory across tools.
- `MEMORY_DASHBOARD_HOST` (optional): local dashboard bind host, default `127.0.0.1`.
- `MEMORY_DASHBOARD_PORT` (optional): local dashboard bind port, default `3030`.
- `MEMORY_LLM_PROVIDER` (optional): `local`, `ollama`, or `anthropic`.
- `ANTHROPIC_API_KEY` (required for `anthropic`).
- `OLLAMA_BASE_URL` (optional): Ollama host (default `http://127.0.0.1:11434`).
- `OLLAMA_MODEL` (optional): generation model (for example `gpt-oss:20`).
- `OLLAMA_EMBEDDING_MODEL` (optional): embeddings model (default `nomic-embed-text`).
- `MEMORY_CONFIG_OVERRIDES` (optional): JSON object matching `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/core/config.ts`.
- `MEMORY_DASHBOARD_HOST` (optional): dashboard bind host, default `127.0.0.1`.
- `MEMORY_DASHBOARD_PORT` (optional): dashboard bind port, default `3030`; use `0` for an ephemeral port.
- `MEMORY_MCP_MAX_JSON_CHARS` (optional): output size guard.
- `MEMORY_MCP_MAX_CHUNK_RESULTS` (optional): max chunk count returned per tier.
- `MEMORY_MCP_MAX_TIER_ZERO_PREVIEW_CHARS` (optional): Tier-0 preview bound.
- `MEMORY_MCP_MAX_CONTENT_PREVIEW_CHARS` (optional): chunk preview bound.
- `MEMORY_MCP_DEBUG_ERRORS` (optional): `true` to include debug error details.

### Example `MEMORY_CONFIG_OVERRIDES`

Use config overrides to tune the new compression fidelity gate and retrieval scorer:

```json
{
  "compressionWorker": {
    "fidelityThreshold": 0.8
  },
  "retrieval": {
    "scorerWeights": {
      "semanticSimilarity": 0.75,
      "accessDecay": 0.25
    }
  }
}
```

Behavior notes:

- The retrieval scorer weights are normalized at runtime.
- `ollama` and `anthropic` honor the configured fidelity threshold.
- The built-in `local` provider defaults to `fidelityThreshold=0` only when no cloud client is available and you did not explicitly override it, so offline fallback remains usable.
- If a local provider is active and `ANTHROPIC_API_KEY` is also set, the runtime exposes hybrid routing: embeddings stay local, compression is local-first, and reasoning-heavy validation/summarization calls can route to cloud.

## Scoped Memory

The ingest tools and `memory.retrieve` support an optional `scope` object:

```json
{
  "level": "global" | "project" | "session",
  "projectId": "repo-id",
  "sessionId": "session-id"
}
```

Validation rules:

- `project` scope requires `projectId`.
- `session` scope requires `sessionId`.
- `global` scope requires neither.

Example project-scoped ingest:

```json
{
  "projectName": "llm-token-memory-optimization",
  "update": {
    "status": "active",
    "owner": "community"
  },
  "scope": {
    "level": "project",
    "projectId": "llm-token-memory-optimization"
  }
}
```

Example session-scoped retrieval:

```json
{
  "query": "what decisions did we make today?",
  "scope": {
    "level": "session",
    "projectId": "llm-token-memory-optimization",
    "sessionId": "codex-run-2026-03-21"
  }
}
```

Scoped retrieval and packed-context visibility:

- `global`: only global memory.
- `project`: global + matching project memory.
- `session`: global + matching project memory + matching session memory.

Scoped writes are exact-only, so the same topic can exist independently at global, project, and session scope.

Current limitation:

- Tier-0 remains global for now. Tier-1, Tier-2, and session actions respect the requested scope today.

## Session Actions And Packed Context

Use `memory.log_action` to record what the agent just read, edited, queried, or decided. The input requires session scope.

Example:

```json
{
  "actionType": "edit",
  "files": ["src/storage/memory-store.ts"],
  "topic": "scope filtering",
  "importance": 0.7,
  "scope": {
    "level": "session",
    "projectId": "llm-token-memory-optimization",
    "sessionId": "codex-run-2026-03-22"
  }
}
```

Use `memory.pack_context` to assemble a scored context bundle from memory, the current session log, repo graph context, and repo convention files.

Example:

```json
{
  "query": "what did we change in scope filtering?",
  "taskType": "follow_up",
  "tokenBudget": 1200,
  "scope": {
    "level": "session",
    "projectId": "llm-token-memory-optimization",
    "sessionId": "codex-run-2026-03-22"
  }
}
```

`memory.pack_context` returns:

- ordered items with scores and per-item previews
- `contextText` ready to inject into an LLM prompt
- a passive footer with token budget and scope summary
- pack metadata including token totals and source breakdown
- a `traceId` you can pass into `memory.inspect` for exact pack/candidate explainability

Use `memory.evaluate_trace` when you want to provide explicit success, partial, or miss feedback for a pack after you see how useful it was.

Example:

```json
{
  "traceId": "last-pack-trace-id",
  "outcome": "partial",
  "missedFiles": ["src/auth.ts"],
  "turnsToComplete": 4,
  "qualitySignal": 0.6
}
```

Project-context notes:

- `graph` and `convention` sources activate for `project` and `session` scopes.
- The MCP server uses its current working directory as the default project root, so start it from the repo you want indexed.
- The first `project` or `session` packed-context request in a workspace now performs Phase 2D hydration: graph indexing, convention refresh, recent-session continuity lookup, and warming of hot query embeddings.
- `memory.stats` now reports `projectId`, `graphNodeCount`, `graphEdgeCount`, `hydration`, and `routing`.
- `memory.stats` now also reports `traceCount` and `traceFeedbackCount`.

Useful `memory.stats` fields for Phase 2D:

- `hydration.mode`: `idle`, `cold`, or `warm`
- `hydration.warmedEmbeddingCount`: how many hot query embeddings were preloaded during the last hydration run
- `routing.currentDecisions.embedding`: whether embeddings are currently local or cloud
- `routing.currentDecisions.question_generation` / `routing.currentDecisions.answering`: whether quality-sensitive reasoning paths are using cloud
- `routing.lastFidelityScore`: the last compression fidelity score recorded by the worker
- `traceCount` / `traceFeedbackCount`: durable trace and feedback totals currently stored
- `archivedChunkCount`: how many chunks have been archived out of active memory

## Local Dashboard

The repo now ships a read-only local dashboard that reuses the same runtime bootstrap as the MCP server.

Start it with:

```bash
npm run dashboard
```

The dashboard is intended for local trust/debug workflows, not as a second control plane. It now exposes a question-oriented v2 view:

- `Knowledge`: project briefing, memory clusters, convention rules, and key files
- `Try It`: dry-run `memory.pack_context` simulation for a query, task type, and token budget
- `Health`: freshness/compression summaries plus `pin`, `archive`, and `refresh` actions
- `Activity`: timeline view over session actions, traces, ingestion, compression, and archive events
- `Dev View`: the original internal inspector for component-level debugging

Current limits:

- no `memory.dashboard` MCP tool yet
- no historical weight time series yet
- graph visualization is still a lightweight file-level preview

Useful local checks:

```bash
npm run build
npm run dashboard
```

Then verify:

- `/` loads the v2 shell and `/legacy` loads the original inspector
- `POST /api/simulate` returns results without creating a durable trace
- `POST /api/memory-health/pin`, `/archive`, and `/refresh` succeed for known chunk ids
- `/api/timeline` returns trace and session-action entries

The dashboard intentionally reuses the same runtime bootstrap helpers as MCP, so `MEMORY_DB_PATH` and `MEMORY_CONFIG_OVERRIDES` behave the same in both entrypoints. Use `memory.inspect` when you want the same evidence directly at the MCP layer.

Example summary request:

```json
{
  "view": "summary"
}
```

Example packed-context inspection:

```json
{
  "view": "pack",
  "traceId": "last-pack-trace-id"
}
```

Example candidate inspection for the same pack:

```json
{
  "view": "candidates",
  "traceId": "last-pack-trace-id",
  "limit": 10
}
```

Current inspect views:

- `summary`: runtime stats, current weight profiles, snapshot history count, and recent inspectable `traceId` values
- `candidates`: candidate pool for a recorded trace with `selectionReasonCode`, `selectionReason`, and pack-time budget/source-cap/diversity details
- `pack`: packed and ordered context with positions, `droppedByReason`, and dropped candidate details
- `traces`: recent trace history recorded by the packer, including `hasSnapshot` and any stored explicit or implicit feedback
- `weights`: scorer weights and drift from defaults
- `graph`: current indexed file graph summary
- `conventions`: parsed repo instruction chunks and sync summary
- `archived`: archived chunk summaries and archive reasons

Explainability notes:

- `memory.inspect` can target recent historical packs by `traceId`, not just the latest pack.
- The runtime currently retains the most recent 25 assembly snapshots in memory.
- Explicit drop reasons currently include `budget`, `source_cap`, `diversity`, and `zero_tokens`.
- Archived chunks are recoverable through `memory.inspect { "view": "archived" }` after `memory.rebalance` evicts them from active memory.
- Trace feedback itself is durable in SQLite even though snapshot-level inspect history is still in-memory.
- `memory.log_action` can auto-record an implicit miss when the agent reads files that were not packed, and a quick `decision` outcome can auto-record an implicit success.

Archive behavior:

- `memory.rebalance` now archives chunks when all three conditions hold:
  - `accessCount == 0`
  - computed `decayScore < 0.01`
  - no activity for 30+ days
- Archived chunks move from `memory_chunks` to `archived_chunks`.
- They leave active retrieval and Tier-2 vector search, but remain visible through `memory.inspect`.

Current v1 limits:

- `global` `memory.pack_context` calls do not inject repo graph or convention context.
- The graph is file-level and import-aware; it is not yet a full symbol graph or interactive inspector.
- Convention parsing currently focuses on common agent/rules files rather than arbitrary docs.
- Phase 2D hydration is lazy on first `memory.pack_context` use for `project` or `session` scope; it is not a background watcher or constructor-time warmup yet.
- Inspect snapshot history is in-memory only today, so it resets on runtime restart.

## Centralized Multi-LLM Setup

For Codex, Claude Code, OpenCode, and similar MCP clients, point all of them to the same `MEMORY_DB_PATH` so memory/tokens are shared.

Example shared path:

- `/Users/thepradeeps/.llm-central-memory/memory.sqlite`

Then configure each client’s MCP server entry to use:

- command: `node`
- args: `["/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js"]`
- env: `{"MEMORY_DB_PATH":"/Users/thepradeeps/.llm-central-memory/memory.sqlite","MEMORY_LLM_PROVIDER":"ollama","OLLAMA_MODEL":"gpt-oss:20"}`

For full architecture, operations, and scaling notes see:

- `/Users/thepradeeps/Documents/llm-token-memory-optimization/docs/centralized-memory-token-management.md`
