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

## Unified Context Phase 2D (Hydration + Routing) - 2026-03-22

Decision: Added a lazy `ContextHydrator` and `RoutedLLMClient` to the MCP runtime so `memory.pack_context` can warm graph/convention state, hot query embeddings, and session continuity while preserving the existing `LLMClient` interface and MCP tool surface.

Reason: The unified context architecture needed Phase 2D to be real, not advisory. Hydration reduces cold-start overhead before packing, and routed execution enables hybrid local/cloud behavior without forcing every downstream component to understand multiple providers.

Alternatives Rejected: Constructor-time background hydration, which would add hidden async startup behavior, and widening the `LLMClient` contract with provider-specific methods or prompt-tagged routing metadata.

Risk: Hydration is still lazy on first `project` or `session` `memory.pack_context` use rather than watcher-driven, and the graph remains file-level rather than a full symbol graph.

Follow-up: Add `memory.inspect` visibility hooks, richer graph/symbol awareness, and optional persistent feedback learning on top of the new hydration/routing summaries.

## Unified Context Phase 3B (memory.inspect) - 2026-03-22

Decision: Added `memory.inspect` as a first-class MCP tool backed by `src/pipeline/inspector.ts`, using the last recorded assembly snapshot plus live graph/convention/runtime state instead of creating a second retrieval pipeline.

Reason: Community users need to understand what was packed, why it was selected, and what repo context is currently active without reading raw logs or rerunning tests.

Alternatives Rejected: Returning debug internals on every `memory.pack_context` call and exposing graph/convention state only through `memory.stats`, which would not provide candidate-level or pack-level visibility.

Risk: Trace history is still in-memory and short-lived, and graph/convention inspection remains a v1 snapshot rather than a full interactive explorer.

Follow-up: Persist trace feedback, add richer graph inspection, and connect future archive/eviction views into `memory.inspect`.

## Unified Context Phase 3A (Persistent Trace Feedback + Weight Learning) - 2026-03-22

Decision: Added durable `retrieval_traces` and `trace_feedback` storage, introduced `memory.evaluate_trace` for explicit trace outcomes, and wired a `TraceWeightLearner` that recomputes per-task signal weights from persisted feedback and applies them to `AdaptiveScorer`.

Reason: The architecture already had a trace logger stage and adaptive scorer, but the loop was not closed. Community users need outcomes to survive restarts, and the runtime needs a conservative way to improve future packs from actual usage instead of static heuristics alone.

Alternatives Rejected: Keeping feedback in-memory only, making the scorer query SQLite directly, and learning source-budget ratios before learning the signal weights that the current scorer actually uses.

Risk: Learned weights are still live runtime state derived from stored traces rather than independently versioned snapshots, and the implicit-success heuristic is intentionally conservative.

Follow-up: Add historical weight snapshots, richer trace analytics, and exportable evaluation views for longer-horizon tuning.

## Unified Context Phase 3B Explainability Refinement - 2026-03-22

Decision: Extended the packer and inspector so recent assembly snapshots are addressable by `traceId` and unselected candidates carry explicit drop reasons (`budget`, `source_cap`, `diversity`, `zero_tokens`).

Reason: Community users need to answer both "why was this packed?" and "why was this candidate excluded?" without rerunning retrieval or reading raw test fixtures.

Alternatives Rejected: Keeping `memory.inspect` latest-pack only and expecting clients to infer drop reasons from score order or remaining budget after the fact.

Risk: Explainability history still lives in-memory and is capped to a short recent window, so restart durability and long-horizon audits remain future work.

Follow-up: Persist inspectable trace history, connect feedback scoring to traces, and expand graph inspection beyond the current file-level snapshot.

## Unified Context Phase 3C (Local Dashboard) - 2026-03-22

Decision: Added a read-only `node:http` dashboard entrypoint in `src/dashboard/server.ts`, packaged static assets under `src/dashboard/public`, and wired `npm run dashboard` so community users can inspect runtime health, traces, pack/candidate explainability, learned weights, repo graph state, and convention sync state from the built output.

Reason: The unified context pipeline had enough internal visibility to debug from tests and MCP calls, but community usage needs a lighter feedback loop for demos, onboarding, and day-to-day inspection.

Alternatives Rejected: Pulling dashboard lifecycle control into MCP before the HTTP surface existed and introducing a heavier web framework for a static, local-only inspection UI.

Risk: The shipped dashboard entrypoint was intentionally conservative. It used a read-only inspector layout, had no session timeline, and kept graph visualization lightweight until the Phase 5 redesign proved what community users actually needed.

Follow-up: Superseded by Phase 5. Keep the HTTP surface local-first, decide whether `memory.dashboard` belongs in the MCP surface, and deepen graph interactivity only if the simpler question-oriented view stops being sufficient.

## Unified Context Phase 4A (Archive Eviction) - 2026-03-22

Decision: Added an `archived_chunks` table plus store/rebalancer support so `memory.rebalance` archives stale zero-access chunks instead of deleting them, and exposed the archive through `memory.inspect` and runtime stats.

Reason: Long-running community installations need memory hygiene that does not silently destroy recoverability. Archiving keeps active retrieval lean while preserving enough evidence to debug or restore policy decisions later.

Alternatives Rejected: Hard deletion during rebalance and leaving archived chunks in `memory_chunks` with a soft-delete flag, which would complicate retrieval filtering and Tier-2 search.

Risk: Archive policy is intentionally conservative and currently fixed to one rule (`stale_zero_access`). More nuanced archive/restore policies may be needed after real workload feedback.

Follow-up: Add archive restore/export flows only if community usage proves they are needed, and benchmark how much archive eviction improves retrieval precision on older databases.

## Unified Context Phase 4B (Benchmark Harness) - 2026-03-22

Decision: Added an executable benchmark runner under `src/benchmark`, backed by the published suite/report JSON contract, with a built entrypoint at `dist/src/benchmark/main.js`, Markdown summary rendering, and isolated synthetic fixture generation per benchmark case.

Reason: Community release needs more than a benchmark vocabulary. It needs a repeatable, low-risk way to compare `baseline` retrieval against the shipped unified `pipeline` path without mutating a user's real memory DB or depending on network services.

Alternatives Rejected: Benchmarking directly against a contributor's live workspace state, inventing benchmark-only runtime surfaces outside `memory.retrieve` and `memory.pack_context`, and fabricating subjective scores for `turnsToResolution` or `answerSpecificity` before a trustworthy review loop exists.

Risk: The runner is intentionally conservative. It keeps manual-review metrics pending, uses synthetic fixtures derived from suite metadata, and should be treated as a regression harness rather than a public leaderboard.

Follow-up: Add optional manual-review attachment flow for subjective metrics, expand suite coverage, and only then consider publishing measured project claims from generated reports.

## Unified Context Phase 5 (Dashboard Redesign) - 2026-03-22

Decision: Replaced the v1 component-organized dashboard landing page with a question-oriented v2 shell in `src/dashboard/public/index-v2.html`, backed by modular tab renderers and dedicated backend builders/routes for `Knowledge`, `Try It`, `Health`, and `Activity`, while preserving the original inspector behind a `Dev View` toggle.

Reason: The v1 dashboard answered "what internals exist?" while community users need faster answers to "what does the system know?", "what will it pack?", "what needs attention?", and "what happened?".

Alternatives Rejected: Continuing to grow the v1 internals-first UI, replacing the local dashboard with an MCP-only experience, and introducing a heavier frontend framework before the browser UX proved stable.

Risk: The redesigned dashboard is still intentionally local-first. Graph visualization remains file-level, the legacy dev view is iframe-based rather than fully unified, and the health actions are operational helpers rather than a complete admin surface.

Follow-up: Decide whether `memory.dashboard` belongs in the MCP surface, deepen graph visualization only if users need it, and add richer historical analytics only after the question-oriented workflow proves sufficient.
