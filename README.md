# LLM Token Memory Optimization

Centralized memory and token management for multi-LLM workflows, exposed through an MCP server and Claude Code plugin packaging.

## What this gives you

- Shared memory store across tools (Codex, Claude Code, OpenCode, other MCP clients).
- Token-budgeted retrieval (Tier-0, Tier-1, Tier-2).
- Ingestion adapters for profile, project, conversation, and knowledge-base content.
- Compression + rebalancing workflows to keep memory useful and cost-aware.
- Local question-oriented dashboard with Knowledge, Try It, Health, Activity, and Dev View.
- Benchmark harness with JSON reports and Markdown summaries for community evaluation.
- Safe MCP boundary policies (typed errors, payload caps, preview truncation).

## Project layout

- Core contracts/config: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/core`
- Storage/index/cache: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/storage`
- Compression engine: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/compression`
- Ingestion adapters: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/ingesters`
- Retrieval pipeline: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/retrieval`
- Rebalancer: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/rebalancer`
- Unified context pipeline: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/pipeline`
- Repo graph + dashboard: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/graph`, `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/dashboard`
- MCP runtime/server: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/mcp`
- Plugin manifests: `/Users/thepradeeps/Documents/llm-token-memory-optimization/.claude-plugin/plugin.json`, `/Users/thepradeeps/Documents/llm-token-memory-optimization/.claude-plugin/.mcp.json`, `/Users/thepradeeps/Documents/llm-token-memory-optimization/.mcp.json`

## Requirements

- Node.js 20+
- npm

## Setup

```bash
cd /Users/thepradeeps/Documents/llm-token-memory-optimization
npm install
npm run typecheck
npm test
npm run build
```

## Run the MCP server

```bash
npm run mcp
```

Dev mode (build then run):

```bash
npm run mcp:dev
```

## Run the local dashboard

```bash
npm run dashboard
```

What this does:

- runs `npm run build`
- copies `src/dashboard/public` into `dist/src/dashboard/public`
- starts `dist/src/dashboard/server.js`

Default address: `http://127.0.0.1:3030`

Optional overrides:

- `MEMORY_DASHBOARD_HOST`
- `MEMORY_DASHBOARD_PORT`
- `MEMORY_DB_PATH`
- `MEMORY_CONFIG_OVERRIDES`

The dashboard reuses the same runtime bootstrap as the MCP server. The v2 question-oriented view surfaces:

- `Knowledge`: project briefing, cluster summaries, convention rules, and key files
- `Try It`: dry-run context simulation for a query, task type, and token budget
- `Health`: freshness bands, flagged chunks, and `pin` / `archive` / `refresh` actions
- `Activity`: session timeline, traces, ingestion/compression/archive events
- `Dev View`: the legacy component-oriented inspector behind a toggle

Current limits:

- no `memory.dashboard` MCP tool yet
- the graph remains a lightweight file-level view, not a symbol-level explorer
- learned weights are shown as current state, not historical time series

## Run the benchmark harness

```bash
npm run benchmark
```

Useful variants:

```bash
npm run benchmark -- --format json
npm run benchmark -- --case cross-file-debug-01 --format json --output benchmarks/reports/latest-cross-file.json
npm run benchmark -- --case follow-up-01 --format markdown
```

What this does:

- loads `benchmarks/fixtures/community-core-suite.example.json`
- materializes isolated synthetic fixture roots from suite metadata
- compares `baseline` retrieval against the shipped unified `pipeline` path
- prints either a Markdown summary or a JSON report

Current hardening choices:

- runs each case on an in-memory SQLite database
- uses the local deterministic LLM client by default
- isolates every case in its own temp workspace
- keeps `turnsToResolution` and `answerSpecificity` as manual-review metrics in this runner version

## Benchmark quick test

If you want to verify the harness locally before sharing it, this is the fastest path:

```bash
npm run build
npm run benchmark -- --format markdown
npm run benchmark -- --format json --output benchmarks/reports/local-draft-report.json
```

What to check in the JSON report:

- `suite.suiteId` should match the suite metadata file
- every case should have both `results.baseline` and `results.pipeline`
- pipeline cases should usually include `traceIds`
- `assessment.winner` and `assessment.summary` should be present for every case
- `manualReview.reviewedCases` may stay empty in this runner version

Quick one-liner to inspect the saved report:

```bash
node -e "const report=require('./benchmarks/reports/local-draft-report.json'); console.log(report.cases.map(c => ({caseId:c.caseId,winner:c.assessment.winner,targetMet:c.assessment.targetMet,traceIds:c.results.pipeline.traceIds.length})))"
```

Good single-case smoke tests:

- `npm run benchmark -- --case cross-file-debug-01 --format markdown`
- `npm run benchmark -- --case follow-up-01 --format json`
- `npm run benchmark -- --case cold-start-01 --format markdown`

## Configure shared central memory (recommended)

Use one SQLite path for all MCP clients:

```bash
export MEMORY_DB_PATH=/Users/thepradeeps/.llm-central-memory/memory.sqlite
export MEMORY_LLM_PROVIDER=ollama
export OLLAMA_BASE_URL=http://127.0.0.1:11434
export OLLAMA_MODEL=gpt-oss:20b
# Optional embedding model override:
# export OLLAMA_EMBEDDING_MODEL=nomic-embed-text
```

Make sure the embedding model is installed in Ollama:

```bash
ollama pull nomic-embed-text
```

The runtime normalizes Ollama embedding vectors to the configured index dimension
(`vectorIndex.dimensions`, default `1536`) so mixed model dimensions do not break indexing.

All clients pointed at the same `MEMORY_DB_PATH` share memory and token decisions.

## Claude Code plugin usage

This repo includes separate configs for Claude plugin packaging and generic local MCP clients:

- `/Users/thepradeeps/Documents/llm-token-memory-optimization/.claude-plugin/plugin.json`
- `/Users/thepradeeps/Documents/llm-token-memory-optimization/.claude-plugin/.mcp.json`
- `/Users/thepradeeps/Documents/llm-token-memory-optimization/.mcp.json`

The Claude plugin config runs:

- command: `node`
- args: `${CLAUDE_PLUGIN_ROOT}/dist/src/mcp/main.js`

Build before using the plugin runtime:

```bash
npm run build
```

## Use from any MCP client

Point the client’s MCP server entry to:

- command: `node`
- args: `[/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js]`
- env: `MEMORY_DB_PATH`, `MEMORY_LLM_PROVIDER`

The checked-in `/Users/thepradeeps/Documents/llm-token-memory-optimization/.mcp.json` already uses that absolute built path, so tools like Codex can load it directly without plugin-specific variable expansion.

## Codex Desktop (UI) setup

Use these exact values in the MCP server form:

- Command to launch: `node`
- Arguments: `dist/src/mcp/main.js`
- Working directory: `/Users/thepradeeps/Documents/llm-token-memory-optimization`
- Environment variables:
  - `MEMORY_DB_PATH=/Users/thepradeeps/.llm-central-memory/memory.sqlite`
  - `MEMORY_LLM_PROVIDER=ollama`
  - `OLLAMA_BASE_URL=http://127.0.0.1:11434`
  - `OLLAMA_MODEL=gpt-oss:20b`

Important:
- Do not use only `main.js` as the argument.
- Do not use `/dist/src/mcp/main.js` (leading slash) unless it is a valid absolute path.
- If you set working directory to `/Users/thepradeeps/Documents/llm-token-memory-optimization`, then `dist/src/mcp/main.js` is the correct relative argument.

## Generic MCP config template (other apps)

For any stdio MCP client, use this shape:

```json
{
  "mcpServers": {
    "central-memory": {
      "command": "node",
      "args": [
        "/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js"
      ],
      "env": {
        "MEMORY_DB_PATH": "/Users/thepradeeps/.llm-central-memory/memory.sqlite",
        "MEMORY_LLM_PROVIDER": "ollama",
        "OLLAMA_BASE_URL": "http://127.0.0.1:11434",
        "OLLAMA_MODEL": "gpt-oss:20b"
      }
    }
  }
}
```

## App-specific setup snippets

### Claude Code (CLI)

```bash
claude mcp add --transport stdio --scope user \
  --env MEMORY_DB_PATH=/Users/thepradeeps/.llm-central-memory/memory.sqlite \
  --env MEMORY_LLM_PROVIDER=ollama \
  --env OLLAMA_BASE_URL=http://127.0.0.1:11434 \
  --env OLLAMA_MODEL=gpt-oss:20b \
  central-memory -- node /Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js
```

### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "central-memory": {
      "command": "node",
      "args": [
        "/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js"
      ],
      "env": {
        "MEMORY_DB_PATH": "/Users/thepradeeps/.llm-central-memory/memory.sqlite",
        "MEMORY_LLM_PROVIDER": "ollama",
        "OLLAMA_BASE_URL": "http://127.0.0.1:11434",
        "OLLAMA_MODEL": "gpt-oss:20b"
      }
    }
  }
}
```

### OpenCode (`~/.config/opencode/opencode.json`)

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "central-memory": {
      "type": "local",
      "command": [
        "node",
        "/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js"
      ],
      "enabled": true,
      "environment": {
        "MEMORY_DB_PATH": "/Users/thepradeeps/.llm-central-memory/memory.sqlite",
        "MEMORY_LLM_PROVIDER": "ollama",
        "OLLAMA_BASE_URL": "http://127.0.0.1:11434",
        "OLLAMA_MODEL": "gpt-oss:20b"
      }
    }
  }
}
```

### Windsurf (`~/.codeium/windsurf/mcp_config.json` or `~/.codeium/mcp_config.json`)

```json
{
  "mcpServers": {
    "central-memory": {
      "command": "node",
      "args": [
        "/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js"
      ],
      "env": {
        "MEMORY_DB_PATH": "/Users/thepradeeps/.llm-central-memory/memory.sqlite",
        "MEMORY_LLM_PROVIDER": "ollama",
        "OLLAMA_BASE_URL": "http://127.0.0.1:11434",
        "OLLAMA_MODEL": "gpt-oss:20b"
      }
    }
  }
}
```

### VS Code MCP (`.vscode/mcp.json`)

```json
{
  "servers": {
    "central-memory": {
      "type": "stdio",
      "command": "node",
      "args": [
        "/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js"
      ],
      "env": {
        "MEMORY_DB_PATH": "/Users/thepradeeps/.llm-central-memory/memory.sqlite",
        "MEMORY_LLM_PROVIDER": "ollama",
        "OLLAMA_BASE_URL": "http://127.0.0.1:11434",
        "OLLAMA_MODEL": "gpt-oss:20b"
      }
    }
  }
}
```

After changing MCP config in any app:

1. Restart the app (or reload window/session).
2. Re-check MCP status/health.
3. Verify `central-memory` exposes tools:
   `memory.ingest_profile`, `memory.ingest_project`, `memory.ingest_conversation`, `memory.ingest_knowledge`, `memory.log_action`, `memory.inspect`, `memory.pack_context`, `memory.evaluate_trace`, `memory.run_compression_once`, `memory.rebalance`, `memory.retrieve`, `memory.stats`.

## Exposed MCP tools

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

## Environment variables

- `MEMORY_DB_PATH`: SQLite DB path.
- `MEMORY_LLM_PROVIDER`: `local`, `ollama`, or `anthropic`.
- `ANTHROPIC_API_KEY`: required for `anthropic`.
- `OLLAMA_BASE_URL`: Ollama server URL (default `http://127.0.0.1:11434`).
- `OLLAMA_MODEL`: Ollama generation model (for example `gpt-oss:20b`).
- `OLLAMA_EMBEDDING_MODEL`: Ollama embeddings model (default `nomic-embed-text`).
- `MEMORY_CONFIG_OVERRIDES`: JSON config override.
- `MEMORY_DASHBOARD_HOST`: dashboard bind host (default `127.0.0.1`).
- `MEMORY_DASHBOARD_PORT`: dashboard bind port (default `3030`, use `0` for an ephemeral port).
- `MEMORY_MCP_MAX_JSON_CHARS`: response payload cap.
- `MEMORY_MCP_MAX_CHUNK_RESULTS`: max chunk results per tier.
- `MEMORY_MCP_MAX_TIER_ZERO_PREVIEW_CHARS`: Tier-0 preview cap.
- `MEMORY_MCP_MAX_CONTENT_PREVIEW_CHARS`: chunk preview cap.
- `MEMORY_MCP_DEBUG_ERRORS`: `true` to include debug details.

Hybrid routing note:

- If `MEMORY_LLM_PROVIDER` resolves to `local` or `ollama` and `ANTHROPIC_API_KEY` is also set, the runtime now keeps embeddings local, prefers local-first compression, and routes reasoning-heavy validation/summarization calls to cloud when available.
- If the runtime only has a cloud provider, `memory.stats.routing` will show cloud decisions for every operation.

## Compression and retrieval tuning

`MEMORY_CONFIG_OVERRIDES` is the main community-facing tuning hook. It accepts a JSON object matching `src/core/config.ts`.

Useful knobs:

- `compressionWorker.fidelityThreshold`: minimum fidelity score required before a compressed chunk is accepted.
- `retrieval.scorerWeights.semanticSimilarity`: weight for embedding similarity in Tier-2 ranking.
- `retrieval.scorerWeights.accessDecay`: weight for decay/access history in Tier-2 ranking.

Example:

```bash
export MEMORY_CONFIG_OVERRIDES='{
  "compressionWorker": {
    "fidelityThreshold": 0.82
  },
  "retrieval": {
    "scorerWeights": {
      "semanticSimilarity": 0.8,
      "accessDecay": 0.2
    }
  }
}'
```

Notes:

- `semanticSimilarity` and `accessDecay` are normalized at runtime, so they do not have to sum exactly to `1.0`.
- Ollama and Anthropic providers use the configured fidelity threshold during compression.
- The built-in `local` provider is a deterministic fallback. To preserve offline usability, it defaults to `fidelityThreshold=0` only when no cloud client is available and you did not explicitly override it.

## Scoped memory usage

Every ingest tool and `memory.retrieve` now accepts an optional `scope` object:

```json
{
  "level": "global" | "project" | "session",
  "projectId": "repo-or-workspace-id",
  "sessionId": "session-id"
}
```

Rules:

- `global`: shared memory, no extra identifiers required.
- `project`: isolated to one project and requires `projectId`.
- `session`: isolated to one live session and requires `sessionId`. `projectId` is optional but recommended.

Examples:

```json
{
  "fields": {
    "role": "Staff Engineer"
  },
  "scope": {
    "level": "project",
    "projectId": "llm-token-memory-optimization"
  }
}
```

```json
{
  "query": "current debugging plan",
  "scope": {
    "level": "session",
    "projectId": "llm-token-memory-optimization",
    "sessionId": "codex-run-2026-03-21"
  }
}
```

Visibility behavior during retrieval:

- `global` retrieval sees only global chunks.
- `project` retrieval sees global plus matching project chunks.
- `session` retrieval sees global, matching project chunks, and matching session chunks.

Write behavior stays exact-scope only, so a project-scoped update does not overwrite the global copy of the same topic.

Current limitation:

- Tier-0 remains global in this phase. Scoped retrieval and `memory.pack_context` already filter Tier-1, Tier-2, and session actions correctly, but the Tier-0 summary is not yet rebuilt per scope.

## Context assembly

Phase 2 now extends the context-assembly path with project-aware repo context on top of the existing memory system.

New tools:

- `memory.log_action`: record session events such as `read`, `edit`, `query`, or `decision`.
- `memory.inspect`: inspect runtime state, recent candidate pools, packed context, traces, graph, conventions, scorer weights, and archived chunks.
- `memory.pack_context`: build a scored, packed, ordered context bundle from memory, repo graph context, convention files, and session actions.
- `memory.evaluate_trace`: record explicit `success`, `partial`, or `miss` feedback for a prior `traceId` and refresh learned scorer weights.

Example session action:

```json
{
  "actionType": "decision",
  "topic": "scope filtering",
  "outcome": "Use exact scope for writes and visible scope for retrieval",
  "importance": 0.9,
  "scope": {
    "level": "session",
    "projectId": "llm-token-memory-optimization",
    "sessionId": "codex-run-2026-03-22"
  }
}
```

Example packed context request:

```json
{
  "query": "what did we decide about scope filtering?",
  "taskType": "follow_up",
  "tokenBudget": 1200,
  "scope": {
    "level": "session",
    "projectId": "llm-token-memory-optimization",
    "sessionId": "codex-run-2026-03-22"
  }
}
```

Current source coverage:

- `memory` source: Tier-0, Tier-1, and Tier-2 memory candidates.
- `session` source: logged actions for the current session.
- `graph` source: a lazy file graph built from the current project root. It is active for `project` and `session` scopes.
- `convention` source: repo instructions parsed from files such as `CLAUDE.md`, `AGENTS.md`, `CODEX.md`, `.cursorrules`, `.clinerules`, `.windsurfrules`, and `.github/copilot-instructions.md`.
- `hydration` layer: the first `project` or `session` `memory.pack_context` request now warms the graph, convention cache, recent session continuity, and hot query embeddings before scoring begins.

Current v1 project-context limits:

- Graph and convention sources are only injected for `project` and `session` scopes. A `global` `memory.pack_context` call still stays memory-only.
- The file graph is a dependency-light importer/symbol index for common coding languages. It is not a full tree-sitter symbol graph yet.
- The first `project` or `session` `memory.pack_context` call for a workspace may do a lightweight project scan and convention refresh before later calls reuse cached state.
- `memory.stats` now reports both `hydration` status and `routing` decisions in addition to graph/cache counts.

Useful `memory.stats` fields:

- `hydration.mode`: `idle`, `cold`, or `warm`.
- `hydration.warmedEmbeddingCount`: how many hot query embeddings were preloaded on the last hydration run.
- `traceCount` / `traceFeedbackCount`: durable counts for packed traces and stored feedback records.
- `archivedChunkCount`: how many chunks have been moved out of active memory into the archive table.
- `routing.currentDecisions`: the current per-operation route (`embedding`, `compression`, `question_generation`, `answering`).
- `routing.lastFidelityScore`: the most recent compression fidelity score used by local-first compression routing.

Example `memory.inspect` requests:

```json
{
  "view": "summary"
}
```

```json
{
  "view": "pack",
  "traceId": "last-pack-trace-id"
}
```

```json
{
  "view": "candidates",
  "traceId": "last-pack-trace-id",
  "limit": 10
}
```

Example `memory.evaluate_trace` request:

```json
{
  "traceId": "last-pack-trace-id",
  "outcome": "success",
  "turnsToComplete": 2,
  "qualitySignal": 0.9
}
```

Shipped `memory.inspect` views:

- `summary`: runtime stats, weight profile, snapshot history count, and recent inspectable `traceId` values.
- `candidates`: scored candidates with `selectionReasonCode`, `selectionReason`, and any pack-time budget, source-cap, or diversity details.
- `pack`: ordered pack output plus `droppedByReason`, dropped candidate details, footer, and packed context text.
- `traces`: recent trace history with `hasSnapshot` plus any stored explicit or implicit feedback.
- `weights`: scorer profiles and drift from defaults.
- `graph`: current indexed file-graph summary.
- `conventions`: parsed repo rule/convention chunks and sync summary.
- `archived`: archived chunk summaries recoverable after eviction.

Explainability notes:

- `memory.pack_context` returns the `traceId` you need for precise follow-up inspection.
- The inspector currently retains the most recent 25 assembly snapshots in memory.
- Dropped candidate reasons currently include `budget`, `source_cap`, `diversity`, and `zero_tokens`.
- Trace feedback is durable in SQLite, and learned scorer weights are recomputed from persisted feedback on startup and after each new trace evaluation.
- `memory.log_action` also contributes two lightweight implicit heuristics: reading unpacked files marks an implicit miss, and a quick `decision` with an outcome can mark an implicit success.
- `memory.rebalance` now archives chunks that have `accessCount == 0`, decay below `0.01`, and no activity for 30+ days. Archived chunks leave active retrieval but remain inspectable through `memory.inspect`.

## Local dashboard usage

The local dashboard is the quickest way to demo the unified context pipeline without reading MCP tool output by hand.

- Start it with `npm run dashboard`.
- Open the printed local URL in a browser.
- Use `Knowledge` to confirm what the runtime currently knows about the repo before you trust a pack.
- Use `Try It` to simulate a query without mutating trace history.
- Use `Health` to pin, archive, or refresh chunks that need attention.
- Use `Activity` to inspect recent session actions, traces, ingestion, compression, and archive events.
- Use `Dev View` when you want the older internal inspector for debugging.

Quick local validation:

```bash
npm run build
npm run dashboard
```

Then verify:

- `/` serves the v2 dashboard shell
- `/legacy` serves the original inspector
- `Try It` returns selected and dropped items without increasing `traceCount`
- `Health` can pin, archive, and refresh a chunk
- `Activity` shows trace and timeline events

Current limits:

- It is script-launched only; there is no `memory.dashboard` MCP tool yet.
- Weight visualization shows current profiles and drift from defaults, not historical snapshots.
- Repo graph visualization is based on the current file-level graph, not a full symbol-level explorer.

## Typical operational flow

1. Ingest: `memory.ingest_*`
2. Log active work: `memory.log_action`
3. Compress: `memory.run_compression_once`
4. Rebalance: `memory.rebalance` (use dry-run first)
5. Retrieve or pack: `memory.retrieve` / `memory.pack_context`
6. Evaluate outcomes: `memory.evaluate_trace` for explicit success/partial/miss feedback
7. Inspect: `memory.stats` for counts/health, then `memory.inspect` for pack explainability, candidate drop reasons, feedback state, and project-context debugging

## Testing

```bash
npm test
npm run test:unit
npm run test:contract
npm run test:acceptance
```

## Benchmarking

Workstream 4B now ships an executable harness on top of the published reporting contract and example artifacts.

- Benchmark doc: `/Users/thepradeeps/Documents/llm-token-memory-optimization/docs/benchmark-harness.md`
- Example suite metadata: `/Users/thepradeeps/Documents/llm-token-memory-optimization/benchmarks/fixtures/community-core-suite.example.json`
- Example report: `/Users/thepradeeps/Documents/llm-token-memory-optimization/benchmarks/reports/sample-report.json`

Current intent:

- keep benchmark data and published reports under `benchmarks/`
- keep execution code under `src/benchmark`
- treat JSON reports as the source of truth, with Markdown summaries generated from them
- compare `baseline` against the shipped unified `pipeline` path without inventing benchmark-only runtime surfaces

Recommended release-style verification:

```bash
npm run typecheck
npm run build
npm run test:contract
npm run test:unit
npm run benchmark -- --format json --output benchmarks/reports/release-check.json
```

## Documentation

- MCP runtime and plugin setup: `/Users/thepradeeps/Documents/llm-token-memory-optimization/docs/mcp-integration.md`
- Centralized architecture and operations: `/Users/thepradeeps/Documents/llm-token-memory-optimization/docs/centralized-memory-token-management.md`
- Convention adapter guide: `/Users/thepradeeps/Documents/llm-token-memory-optimization/docs/convention-adapters.md`
- Benchmark harness and report contract: `/Users/thepradeeps/Documents/llm-token-memory-optimization/docs/benchmark-harness.md`
- Architecture decision log: `/Users/thepradeeps/Documents/llm-token-memory-optimization/docs/architecture-log.md`
- Hybrid memory + graph context review: `/Users/thepradeeps/Documents/llm-token-memory-optimization/docs/hybrid-memory-graph-context-review.md`
