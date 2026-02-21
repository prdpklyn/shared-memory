# Architecture Log

## Stage 1 Gate (Foundation) - 2026-02-21

Decision: Implemented Stage 1 as pure modules with strict TypeScript and parser spec-first tests, while centralizing YAML serialization config in `src/formatter/memory-formatter.ts`.

Reason: This stage establishes all shared contracts and deterministic formatting/parsing behavior required by storage, compression, ingestion, and retrieval layers.

Alternatives Rejected: Inlining YAML config in multiple modules and deferring parser edge-case tests until after implementation.

Risk: Parser and table detection logic still carries branch-heavy edge handling that may hide subtle markdown corner cases despite high coverage.

Follow-up: Keep parser and table detector behavior under regression tests as Stage 4 ingesters integrate real markdown sources.

## Stage 2 Gate (Storage Layer) - 2026-02-21

Decision: Implemented SQLite-backed `MemoryStore`, idempotent migration runner, deterministic `VectorIndex` contract, and TTL+LRU `EmbeddingCache` with strict parameterized SQL and transaction guards.

Reason: Stage 2 needed a reliable persistence foundation with enforceable status transitions (Rule R9), transactional tier/index operations (Rule R2), and retrieval primitives for subsequent compression/retrieval stages.

Alternatives Rejected: Non-transactional tier updates, raw SQL string interpolation, and introducing cross-module YAML/format logic into storage.

Risk: `VectorIndex` is currently implemented as deterministic in-process vector scoring with rebuild semantics, while sqlite-vss specific runtime acceleration remains a later integration concern.

Follow-up: Add acceptance-level validation for sqlite-vss runtime behavior and rebuild observability when external vector extension is active.

## Stage 3 Gate (Compression Engine) - 2026-02-21

Decision: Implemented explicit compression state machine, typed Anthropic client abstraction, fidelity validator with calibration corpus scaffolding, and asynchronous compression worker with pool-level rate-limit pause and stale-state recovery.

Reason: Stage 3 establishes robust write-path compression behavior, deterministic error semantics, and contract-validated LLM response handling required before ingestion and retrieval orchestration.

Alternatives Rejected: Directly coupling worker logic to SDK transport details and bypassing state-machine enforcement for status updates.

Risk: Live fidelity calibration remains skipped by default in local runs; acceptance execution depends on network/API credentials and must be run in controlled pre-release workflows.

Follow-up: Run unskipped calibration acceptance in CI/nightly with secured API credentials and persist fidelity trend metrics over time.

## Stage 4 Gate (Ingestion Adapters) - 2026-02-21

Decision: Implemented four typed adapters with explicit update semantics (`merge`, `append`, `summarize`, `immutable`) over shared `MemoryStore` + formatter utilities, including duplicate-topic protection for knowledge ingestion.

Reason: Stage 4 translates heterogeneous inputs into uniform `MemoryChunk` records while preserving adapter-specific lifecycle behavior and maintaining write-through `pending` compression status.

Alternatives Rejected: Adapter-local serialization/merge logic duplication and mutable overwrite behavior for knowledge-base chunks.

Risk: Conversation summarization quality depends on LLM response quality and prompt behavior; deterministic unit tests validate flow but not semantic quality under live model drift.

Follow-up: Add quality/precision acceptance checks for summarization prompts once live acceptance jobs are enabled.

## Stage 5 Gate (Retrieval Pipeline) - 2026-02-21

Decision: Implemented retrieval orchestration with Tier-0 semantic prefilter, weighted relevance scoring (`0.7` similarity / `0.3` access decay), token-budget-constrained top-K packing, and per-chunk Tier-2 access accounting.

Reason: Stage 5 needed to enforce “load only what is relevant” at query time while preserving deterministic budget constraints and observability (`retrievalLatencyMs`, total token estimates).

Alternatives Rejected: Always querying Tier-2 regardless of Tier-0 signal and purely embedding-only ranking without access/decay weighting.

Risk: Current scoring weights are static and may require empirical calibration against real query distributions.

Follow-up: Add offline evaluation harness for retrieval precision/recall and tune scoring weights + thresholds with production-like traces.

## Stage 6 Gate (Maintenance & Rebalancing) - 2026-02-21

Decision: Implemented decay scoring with explicit input guards and a two-phase tier rebalancer (`dryRun` planning + transactional commit) that updates decay, applies tier changes, refreshes Tier-0 index, flags promotions for recompression, and rebuilds vectors.

Reason: Stage 6 enforces long-term memory hygiene while preserving budget and consistency invariants (transactional tier/index updates, Tier-1 token ceiling, and promotion recompression signaling).

Alternatives Rejected: Direct single-pass tier mutation without dry-run planning and non-transactional decay/tier/index writes.

Risk: Current tie-breaking and fixed decay parameterization may need tuning for specific workload access distributions.

Follow-up: Add configurable policy hooks for alternative tier assignment strategies and automated what-if analysis over historical access traces.

## MCP Integration (Tooling Bridge) - 2026-02-21

Decision: Added an MCP stdio wrapper (`src/mcp/*`) that composes existing ingesters, compression worker, retrieval pipeline, and rebalancer behind typed MCP tools for Codex/Claude/OpenCode style clients.

Reason: The core system is now feature-complete; exposing it via MCP provides immediate interoperability without changing existing stage-gated internals.

Alternatives Rejected: Building separate provider-specific adapters per coding tool and duplicating memory orchestration logic outside the core runtime.

Risk: Local vector index state is process-scoped; persisted DB reuse across restarts may need explicit re-embedding/index hydration for optimal Tier-2 retrieval continuity.

Follow-up: Add startup index hydration strategy and optional background sync for persisted compressed chunks.

## Pluginization & Centralized Memory Runtime - 2026-02-21

Decision: Converted MCP integration into plugin-ready packaging (`.claude-plugin/plugin.json` + `.mcp.json`), added explicit MCP boundary policy (sanitized typed errors + output-size/result limits), introduced store batch APIs and targeted aggregate queries, and serialized heavy runtime operations (compression/rebalance queue).

Reason: This enables one centralized, stable memory/token service to be shared across multiple LLM clients while keeping latency and output safety predictable at the plugin boundary.

Alternatives Rejected: Keeping manual MCP-only wiring without plugin manifest, retaining raw error forwarding and unbounded payloads, and preserving N+1 retrieval/access patterns.

Risk: Single-process runtime remains a practical throughput limit for high parallel tool traffic; queueing protects consistency but does not replace multi-process scaling.

Follow-up: Add optional worker-process offload for heavy maintenance operations and startup vector-index hydration from persisted embeddings.
