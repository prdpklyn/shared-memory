# Unified Context Assembly Pipeline -- Implementation Plan

Date: 2026-03-21
Updated: 2026-03-22
Status: Active implementation. Phases 0-2 complete. Phase 3 complete for pipeline + trace + inspect. Phase 4 partially complete (4A archive, 4B benchmark shipped). Phase 5 dashboard redesign shipped with question-oriented tabs, health actions, activity timeline, and dev-view fallback.
Builds on: `docs/hybrid-memory-graph-context-review.md`

## Implementation Status

Architecture conformance:

- The shipped implementation follows the planned pipeline shape: `source -> scope filter -> candidate pool -> adaptive scorer -> budget packer -> orderer -> footer -> trace logger`.
- The main approved v1 deviation is Phase 2 graph depth. The current graph layer is a dependency-light file graph with lexical retrieval and SQLite persistence, not the full tree-sitter symbol graph originally sketched.
- Convention adapters follow the planned extension model and are wired as a first-class `convention` source.
- Phase 2D ships as lazy scope-aware hydration on first `memory.pack_context` use for `project`/`session` scopes rather than eager constructor-time background warmup. This preserves the planned architecture without introducing hidden async startup behavior.
- Phase 5 follows the redesign architecture from this plan: the shipped dashboard is organized around `Knowledge`, `Try It`, `Health`, and `Activity`, with the previous v1 inspector preserved behind a dev-view toggle rather than discarded.

### Completion Ledger

- [x] Phase 0 / 0A: fidelity validator enforced in compression.
- [x] Phase 0 / 0B: retrieval now uses real embeddings instead of synthetic 2D proxies.
- [x] Phase 0 / 0C: retrieval scorer weights are configurable.
- [x] Phase 0 / 0D: scope fields added across schema, storage, ingestion, retrieval, and MCP.
- [x] Phase 1 / 1.0: core pipeline contracts and assembler shell landed.
- [x] Phase 1 / 1A: `MemorySource` shipped.
- [x] Phase 1 / 1B: `SessionLog` + `SessionSource` shipped.
- [x] Phase 1 / 1C: `AdaptiveScorer` shipped.
- [x] Phase 1 / 1D: `BudgetPacker` shipped.
- [x] Phase 1 / 1E: `PositionOrderer` + passive footer shipped.
- [x] Phase 1 integration: `memory.pack_context` and `memory.log_action` shipped end to end.
- [x] Phase 1 integration: `memory.inspect` shipped for summary, candidate, pack, trace, graph, convention, and weight visibility.
- [~] Phase 2 / 2A: graph layer shipped as a file-level incremental graph with SQLite storage and language-aware import parsing. Full tree-sitter symbol graph and watcher-driven updates are still pending.
- [~] Phase 2 / 2B: `GraphSource` shipped with lexical seed matching, graph-rank signals, and 1-2 hop expansion. File-embedding search and deeper dedupe against memory candidates are still pending.
- [x] Phase 2 / 2C: convention adapter layer shipped for common repo instruction files.
- [x] Phase 2 / 2D: startup hydration and cost router shipped through lazy `memory.pack_context` hydration, cached convention parsing, and routed local/cloud LLM execution.
- [x] Phase 3 / 3A: persistent trace feedback and weight learning shipped through durable trace storage, `memory.evaluate_trace`, implicit trace heuristics, and runtime scorer updates.
- [x] Phase 3 / 3B: `memory.inspect` views shipped through `src/pipeline/inspector.ts` and the MCP tool surface, with recent `traceId` history plus candidate/pack drop-reason explainability.
- [~] Phase 3 / 3C: dashboard v1 shipped (server, static assets, API routes). UX redesign required -- current layout shows system internals rather than answering user questions. See Phase 5.
- [x] Phase 4 / 4A: eviction and archive flow shipped through `archived_chunks`, rebalancer archive policy, `memory.inspect` archive visibility, and archived-count stats.
- [x] Phase 4 / 4B: benchmark harness shipped through the published JSON contract, executable runner, isolated fixture generation, and Markdown summary export.
- [ ] Phase 4 / 4C: convention-adapter expansion docs beyond v1 are still pending.
- [x] Phase 5 / 5.0: dashboard redesign tab shell and contracts.
- [x] Phase 5 / 5A: Knowledge tab (project briefing view).
- [x] Phase 5 / 5B: Try It tab (simulated retrieval).
- [x] Phase 5 / 5C: Health tab (memory hygiene).
- [x] Phase 5 / 5D: Activity tab (timeline + traces).
- [x] Phase 5 / 5E: Developer view toggle (preserve current view).
- [x] Phase 5 / 5F: Integration, CSS, new server routes, tests.

### Remaining TODO

- [ ] Upgrade the graph layer from file-level import graph to richer symbol/path awareness if we want closer parity with the original tree-sitter design.
- [x] Add interactive graph/convention inspection hooks so community users can debug what entered a packed context without reading raw test output.
- [ ] Persist inspect history and graph/convention debugging state beyond the current in-memory snapshot window.
- [ ] Add richer learned-weight observability/history if we want long-horizon tuning beyond the current live weight snapshot.
- [ ] Expand benchmark suite coverage and add an optional manual-review attachment flow for subjective metrics.
- [x] Dashboard redesign: replace component-organized layout with user-question-organized tabs (Phase 5).

### Phase 5 Status

- [x] `index-v2.html`, `app-shell.js`, and `styles-v2.css` now provide the shared question-oriented shell.
- [x] `GET /api/knowledge` and `app-knowledge.js` ship the project briefing view.
- [x] `POST /api/simulate` plus `dryRun` assembly support ship the Try It tab without persisting traces.
- [x] `GET /api/memory-health` plus `pin`, `archive`, and `refresh` actions ship the Health tab.
- [x] `GET /api/timeline` and `app-activity.js` ship the Activity timeline view.
- [x] `app-devview.js` preserves the previous v1 inspector behind a toggle.
- [x] Unit, contract, packaging, and coverage checks now pass for the redesigned dashboard.
- [ ] Decide later whether a `memory.dashboard` MCP launcher is worth adding.
- [ ] Deepen graph visualization only if the file-level view proves insufficient for community users.

## Design Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Deployment model | Adaptive hybrid: local for cheap ops, cloud for expensive reasoning | Codebase already supports Ollama, local, Anthropic backends |
| Primary pain points | Cold start, mid-session drift, cross-session amnesia -- all equally | Requires unified pipeline, not point fixes |
| Repo scale | Variable (small to large), auto-adapting | No manual tuning; system must detect scale and adjust |
| Visibility | Passive footer + interactive `memory.inspect` | Trust requires transparency without overhead |

## Architecture Overview

The core insight: the review document's top 4 ranked options (hybrid pre-injection, budget optimizer, session action graph, layered context packs) are one pipeline with four candidate sources, not four separate features.

```
┌──────────────────────────────────────────────────────────────────┐
│                   CONTEXT ASSEMBLY PIPELINE                      │
│                                                                  │
│  Sources (pluggable)                                             │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌───────────────────┐  │
│  │ Memory   │ │ Graph    │ │ Session  │ │ Convention Packs  │  │
│  │ Store    │ │ Index    │ │ Log      │ │ (CLAUDE.md, etc.) │  │
│  │(existing)│ │ (new)    │ │ (new)    │ │ (new)             │  │
│  └────┬─────┘ └────┬─────┘ └────┬─────┘ └───────┬───────────┘  │
│       └─────────────┴──────┬─────┴───────────────┘              │
│                            ▼                                     │
│                   ┌─────────────────┐                            │
│                   │ Scope Filter    │ global / project / session │
│                   └────────┬────────┘                            │
│                            ▼                                     │
│                   ┌─────────────────┐                            │
│                   │ Candidate Pool  │ uniform Candidate items    │
│                   └────────┬────────┘                            │
│                            ▼                                     │
│                   ┌─────────────────┐                            │
│                   │ Adaptive Scorer │ per-item score with        │
│                   │                 │ task-type weights           │
│                   └────────┬────────┘                            │
│                            ▼                                     │
│                   ┌─────────────────┐                            │
│                   │ Budget Packer   │ diversity-aware greedy     │
│                   │                 │ knapsack under token limit │
│                   └────────┬────────┘                            │
│                            ▼                                     │
│                   ┌─────────────────┐                            │
│                   │ Position        │ Lost-in-the-Middle safe    │
│                   │ Orderer         │ placement                  │
│                   └────────┬────────┘                            │
│                            ▼                                     │
│              ┌──────────────────────────┐                        │
│              │ Context Pack + Footer    │ → to LLM               │
│              │ (visibility metadata)    │                        │
│              └──────────────────────────┘                        │
│                            │                                     │
│                            ▼                                     │
│                   ┌─────────────────┐                            │
│                   │ Trace Logger    │ records pack contents,     │
│                   │ + Feedback Loop │ measures usefulness,       │
│                   │                 │ updates scorer weights     │
│                   └─────────────────┘                            │
└──────────────────────────────────────────────────────────────────┘
```

## Core Interfaces (Contract-First for Multi-Agent Work)

Every workstream implements against these contracts. Agents work in parallel on different implementations, integration tests verify assembly.

### Candidate (universal item type)

```typescript
type CandidateSourceType = 'memory' | 'graph' | 'session' | 'convention' | 'custom';

interface Candidate {
  id: string;
  sourceType: CandidateSourceType;
  content: string;
  tokenCount: number;
  embedding: number[] | null;
  scope: MemoryScope;
  signals: CandidateSignals;
  provenance: CandidateProvenance;
}

interface CandidateSignals {
  semanticSimilarity: number;   // 0-1, cosine sim to query
  decayScore: number;           // from existing decay function
  sessionRecency: number;       // 1.0 current session, 0.5 last, 0 older
  graphRank: number;            // 0-1, structural importance
  decisionValue: number;        // 0-1, durable fact weight
}

interface CandidateProvenance {
  sourceFile?: string;          // e.g. "CLAUDE.md", "src/auth.ts"
  ingestionTime: string;
  lastAccessed?: string;
  conventionFormat?: string;    // e.g. "claude-md", "cursorrules"
}
```

### MemoryScope (disambiguation)

```typescript
type ScopeLevel = 'global' | 'project' | 'session';

interface MemoryScope {
  level: ScopeLevel;
  projectId?: string;    // derived from git remote, package.json name, or CWD
  sessionId?: string;    // generated per session
}
```

Auto-detection: `projectId` is resolved from (in priority order):
1. Explicit `projectId` in MCP call
2. `git remote get-url origin` hash
3. `package.json` name field
4. CWD basename

### CandidateSource (pluggable source interface)

```typescript
interface CandidateSource {
  readonly name: string;
  readonly sourceType: CandidateSourceType;
  generate(request: SourceRequest): Promise<Candidate[]>;
}

interface SourceRequest {
  query: string;
  queryEmbedding: number[];
  scope: MemoryScope;
  tokenBudget: number;
  taskType?: TaskType;
}

type TaskType = 'bug_fix' | 'architecture' | 'follow_up' | 'exploration' | 'general';
```

### AdaptiveScorer

```typescript
interface ScorerConfig {
  weights: ScorerWeights;
  taskTypeProfiles: Record<TaskType, ScorerWeights>;
}

interface ScorerWeights {
  semanticSimilarity: number;
  decayScore: number;
  sessionRecency: number;
  graphRank: number;
  decisionValue: number;
}

interface ScoredCandidate {
  candidate: Candidate;
  score: number;
  utilityPerToken: number;    // score / tokenCount
}

interface AdaptiveScorer {
  score(candidates: Candidate[], query: string, taskType: TaskType): ScoredCandidate[];
  updateWeights(feedback: TraceFeedback): void;
}
```

Default weight profiles:

| Task Type | sim | decay | session | graph | decision |
|---|---|---|---|---|---|
| bug_fix | 0.30 | 0.10 | 0.30 | 0.20 | 0.10 |
| architecture | 0.25 | 0.25 | 0.10 | 0.20 | 0.20 |
| follow_up | 0.20 | 0.10 | 0.40 | 0.15 | 0.15 |
| exploration | 0.45 | 0.15 | 0.05 | 0.25 | 0.10 |
| general | 0.30 | 0.20 | 0.15 | 0.20 | 0.15 |

Weights always sum to 1.0 for interpretability.

### BudgetPacker (diversity-aware selection)

```typescript
interface PackerConfig {
  tokenBudget: number;
  diversityPenalty: number;       // lambda, default 0.3
  overlapThreshold: number;       // only penalize similarity above this, default 0.7
  sourceBudgetRatios: Record<CandidateSourceType, number>;  // soft caps per source
}

interface PackResult {
  selected: ScoredCandidate[];
  totalTokens: number;
  budgetUsed: number;             // ratio 0-1
  droppedCount: number;
  diversityScore: number;         // mean pairwise distance of selected
}

interface BudgetPacker {
  pack(scored: ScoredCandidate[], config: PackerConfig): PackResult;
}
```

Selection algorithm (diversity-aware greedy):

```
function pack(scored, config):
  sort scored by utilityPerToken descending
  selected = []
  usedTokens = 0
  sourceTokens = {} per source type

  for each candidate in scored:
    if usedTokens + candidate.tokenCount > config.tokenBudget:
      continue

    sourceCap = config.tokenBudget * config.sourceBudgetRatios[candidate.sourceType]
    if sourceTokens[candidate.sourceType] + candidate.tokenCount > sourceCap:
      continue

    marginalGain = candidate.score
    for each s in selected:
      overlap = cosineSimilarity(candidate.embedding, s.embedding)
      if overlap > config.overlapThreshold:
        marginalGain -= config.diversityPenalty * (overlap - config.overlapThreshold)

    if marginalGain <= 0:
      continue

    selected.push(candidate)
    usedTokens += candidate.tokenCount
    sourceTokens[candidate.sourceType] += candidate.tokenCount

  return selected
```

This is MMR (Maximal Marginal Relevance) with source budget constraints. It is submodular, so greedy gives a (1 - 1/e) ≈ 63% approximation guarantee. Good enough for v1; no need for the v2 upgrade the review document defers.

### PositionOrderer (Lost-in-the-Middle mitigation)

```typescript
interface OrderedPack {
  items: ScoredCandidate[];
  metadata: PackMetadata;
}

interface PackMetadata {
  totalTokens: number;
  sourceBreakdown: Record<CandidateSourceType, { count: number; tokens: number }>;
  topScore: number;
  meanScore: number;
  diversityScore: number;
  scopeUsed: MemoryScope;
  taskTypeUsed: TaskType;
  retrievalLatencyMs: number;
}
```

Ordering rule:

```
1. Position 1:   highest-scoring item (the anchor)
2. Positions 2-N/3:  next highest items (critical zone - top of context)
3. Positions N/3+1 to 2N/3:  lowest-scoring selected items (buried middle)
4. Positions 2N/3+1 to N:  medium-scoring items (recency zone near end)
```

The top-3 items by score never land in the middle third. This directly addresses the "Lost in the Middle" finding.

### TraceFeedback (learning loop)

```typescript
interface TraceEntry {
  traceId: string;
  sessionId: string;
  timestamp: string;
  query: string;
  taskType: TaskType;
  packedItems: { id: string; sourceType: CandidateSourceType; score: number }[];
  totalTokens: number;
  retrievalLatencyMs: number;
}

interface TraceFeedback {
  traceId: string;
  outcome: 'success' | 'partial' | 'miss';
  missedFiles?: string[];          // files agent requested that weren't packed
  turnsToComplete?: number;
  qualitySignal?: number;          // 0-1 if available
}

interface TraceLogger {
  logRetrieval(entry: TraceEntry): void;
  logFeedback(feedback: TraceFeedback): void;
  computeWeightUpdate(): Partial<ScorerWeights>;
}
```

Weight update mechanism:

```
For each traced retrieval with feedback:
  hitSources = sourceTypes of items that were used
  missSources = sourceTypes that should have contributed but didn't

  For each weight w_j:
    if source_j contributed to hits: empirical_j += 1
    if source_j contributed to misses: empirical_j -= 0.5

  Normalize empirical weights to sum to 1.0
  w_j(t+1) = (1 - alpha) * w_j(t) + alpha * empirical_j

  alpha = 0.1 (slow learning, conservative updates)
```

### ConventionAdapter (agent.md, CLAUDE.md, etc.)

```typescript
interface ConventionAdapter {
  readonly name: string;
  readonly filePatterns: string[];
  parse(content: string, filePath: string): ConventionChunk[];
  serialize?(chunks: ConventionChunk[]): string;
}

interface ConventionChunk {
  topic: string;
  content: string;
  kind: 'constraint' | 'preference' | 'workflow' | 'context' | 'policy';
  priority: 'high' | 'medium' | 'low';
}
```

Convention files are ingested as Candidates with:
- `sourceType: 'convention'`
- `signals.decisionValue` set high (0.8-1.0) for constraints/policies
- `scope.level: 'project'` (bound to the project they live in)
- Re-ingested on file change (watch via fs events or check at session start)

### Visibility Layer

#### Passive Footer (attached to every retrieval)

```
--- memory context ---
Sources: 3 memories, 5 files (graph), 2 session notes, 1 convention
Budget: 4,218 / 8,000 tokens (52.7%)
Top signal: src/auth/middleware.ts (score: 0.91, via graph+session)
Scope: project=llm-token-memory / session=a3f2
---
```

Cost: ~60-80 tokens per retrieval. Always on.

#### memory.inspect MCP Tool

```typescript
// New MCP tool: memory.inspect
inputSchema: {
  view: z.enum(['summary', 'candidates', 'pack', 'traces', 'weights', 'graph', 'conventions']),
  traceId: z.string().optional(),
  limit: z.number().optional()
}
```

Views:
- `summary`: current memory stats + scope + weight profile
- `candidates`: last retrieval's full candidate pool with scores
- `pack`: last retrieval's packed items with positions and reasons
- `traces`: recent trace history with outcomes
- `weights`: current scorer weights and how they've drifted from defaults
- `graph`: file/symbol graph summary (node count, edge count, top central files)
- `conventions`: ingested convention files and their parsed chunks

#### Local Web Dashboard (Phase 3 shipped, Phase 5 redesign)

Served on `localhost:PORT` via a lightweight HTTP server (`node:http`, no framework).

**v1 (shipped)** shows system-internal views: runtime health cards, trace table, pack/candidate detail, weight bar chart, graph SVG, convention table. Organized by system component.

**v2 (Phase 5 redesign)** reorganizes around user questions via four tabs:
- **Knowledge**: "What does the system know about my project?"
- **Try It**: "What will it pack for this query?"
- **Health**: "What's fresh, what's stale, what needs attention?"
- **Activity**: "What happened?"

See Phase 5 for full specification and multi-agent workstream breakdown.

## Phase 0: Foundation Fixes

Status: Complete

Duration: 3-5 days
Dependencies: None (all independent)
Multi-agent: 4 parallel workstreams

### Workstream 0A: Wire Fidelity Validator into Compression

**Files:** `src/compression/compression-worker.ts`
**Current state:** Validator is injected but ignored (`void this.validator`)
**Change:** After LLM compression succeeds, run `this.validator.validate(original, compressed)`. If `fidelityScore.score < 0.7`, reject compression and increment retry. Only transition to `complete` when fidelity passes.

```typescript
// In processChunk, after successful LLM compression:
const fidelity = await this.validator.validate(chunk.content, compressed);
if (fidelity.score < FIDELITY_THRESHOLD) {
  // treat as failure, increment retry
  return this.handleCompressionFailure(chunk, `fidelity ${fidelity.score} < ${FIDELITY_THRESHOLD}`);
}
```

**Test:** Existing calibration corpus (`test/calibration/bad-compressions/`) should fail fidelity. Good compressions should pass.

### Workstream 0B: Fix Synthetic Embeddings in Retrieval

**Files:** `src/retrieval/retrieval-pipeline.ts`, `src/retrieval/relevance-scorer.ts`
**Current state:** Pipeline passes `[1, 0]` to `scoreChunks` instead of real query embedding. The `buildSimilarityEmbeddings` function creates 2D synthetic vectors from distances.
**Change:** Pass the actual `queryEmbedding` to `scoreChunks`. Retrieve real chunk embeddings from the vector index or embedding cache. Update `scoreChunks` to handle full-dimensional embeddings.

**Test:** Verify cosine similarity between query and chunk embeddings matches expected values from the vector index search.

### Workstream 0C: Make Scoring Weights Configurable

**Files:** `src/retrieval/relevance-scorer.ts`, `src/core/config.ts`, `src/core/types.ts`
**Current state:** Hardcoded `0.7 * embeddingSimilarity + 0.3 * accessWeight`.
**Change:** Add `scorerWeights` to `AppConfig`. Pass weights through `RetrievalPipelineConfig` into `scoreChunks`.

```typescript
// config.ts addition
scorerWeights: {
  semanticSimilarity: 0.7,
  accessDecay: 0.3
}
```

**Test:** Verify different weight configs produce different scoring orders on the same input.

### Workstream 0D: Add Scope Field to Schema and Ingestion

**Files:** `src/core/types.ts`, `src/storage/migrations/002-add-scope.sql`, `src/storage/memory-store.ts`, all ingesters
**Change:**
1. Add `scope_level`, `project_id`, `session_id` columns to `memory_chunks` table.
2. Add `MemoryScope` type to `types.ts`.
3. Update `MemoryChunk` interface with scope fields.
4. Update all ingesters to accept and store scope.
5. Update `MemoryStore.getByTier()` to accept optional scope filter.

**Test:** Verify chunks stored with `projectId = "A"` are not returned when querying with `projectId = "B"`.

### Phase 0 Integration Check

All four workstreams modify different files. No merge conflicts expected. After all four merge:
- Run full test suite: `vitest run --coverage`
- Verify compression now rejects low-fidelity results
- Verify retrieval uses real embeddings
- Verify scoring weights are configurable
- Verify scope filtering works

## Phase 1: Core Pipeline

Status: Complete for the core assembly path and shipped MCP visibility tooling.

Duration: 1-2 weeks
Dependencies: Phase 0 complete
Multi-agent: 5 parallel workstreams (after interface contracts are merged)

### Step 1.0: Merge Interface Contracts (serial, 1 day)

One agent creates the interface files. All other agents implement against them.

**New files:**
- `src/pipeline/types.ts` -- `Candidate`, `MemoryScope`, `CandidateSource`, `ScoredCandidate`, `PackResult`, `OrderedPack`, `PackMetadata`, `TraceEntry`, `TraceFeedback`
- `src/pipeline/context-assembler.ts` -- orchestrator shell (calls source → score → pack → order)

### Workstream 1A: MemorySource (adapter for existing store)

**Files:** `src/pipeline/sources/memory-source.ts`
**Implements:** `CandidateSource`
**Logic:** Wraps existing `RetrievalPipeline` output. Converts `MemoryChunk[]` to `Candidate[]`. Maps `decayScore` → `signals.decayScore`, computes `semanticSimilarity` from embedding cache.

**Test contract:** Given a populated memory store, `generate()` returns `Candidate[]` with all required signal fields populated.

### Workstream 1B: SessionLogSource

**Files:** `src/pipeline/sources/session-source.ts`, `src/pipeline/session-log.ts`
**Implements:** `CandidateSource`
**Logic:**
- `SessionLog` is an append-only in-memory log (persisted to SQLite between sessions).
- Records: `{ actionType: 'read' | 'edit' | 'query' | 'decision', files: string[], topic: string, timestamp: string }`
- `generate()` returns recent actions as Candidates with high `sessionRecency`.

**Schema:**
```sql
CREATE TABLE session_actions (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  files TEXT,           -- JSON array
  topic TEXT,
  importance REAL DEFAULT 0.5,
  outcome TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_session_actions_session ON session_actions(session_id);
```

**Test contract:** Log 5 actions, generate candidates, verify `sessionRecency` decreases for older actions.

### Workstream 1C: AdaptiveScorer

**Files:** `src/pipeline/scorer.ts`
**Implements:** `AdaptiveScorer`
**Logic:**
```
score(candidate, taskType):
  w = taskTypeProfiles[taskType]
  s = w.semanticSimilarity * candidate.signals.semanticSimilarity
    + w.decayScore * candidate.signals.decayScore
    + w.sessionRecency * candidate.signals.sessionRecency
    + w.graphRank * candidate.signals.graphRank
    + w.decisionValue * candidate.signals.decisionValue
  return { candidate, score: s, utilityPerToken: s / candidate.tokenCount }
```

Weights are loaded from config, updatable via `updateWeights()`.

**Test contract:** Same candidates scored with `bug_fix` vs `architecture` profiles produce different orderings.

### Workstream 1D: BudgetPacker

**Files:** `src/pipeline/packer.ts`
**Implements:** `BudgetPacker`
**Logic:** MMR-based greedy selection with source budget caps. See algorithm in interfaces section above.

**Test contract:**
1. Given 20 candidates and budget of 2000 tokens, selects subset fitting budget.
2. With two near-duplicate candidates (similarity > 0.9), only one is selected.
3. Source budget caps are respected (e.g., no more than 60% from any one source).

### Workstream 1E: PositionOrderer + Passive Footer

**Files:** `src/pipeline/orderer.ts`, `src/pipeline/footer.ts`
**Implements:** `PositionOrderer`
**Logic:** See ordering rule in interfaces section. Top-3 items never land in middle third.

**Footer:** Generates the passive visibility string (~60-80 tokens) from `PackMetadata`.

**Test contract:** Given 9 items, the top-3 scored items never appear in positions 4-6.

### Phase 1 Integration

After all workstreams merge:

**New file:** `src/pipeline/context-assembler.ts`

```typescript
class ContextAssembler {
  constructor(
    private sources: CandidateSource[],
    private scorer: AdaptiveScorer,
    private packer: BudgetPacker,
    private orderer: PositionOrderer,
    private traceLogger: TraceLogger,
    private scopeResolver: ScopeResolver
  ) {}

  async assemble(request: AssemblyRequest): Promise<OrderedPack> {
    const scope = this.scopeResolver.resolve(request);
    const candidates = await this.generateCandidates(request, scope);
    const scored = this.scorer.score(candidates, request.query, request.taskType);
    const packed = this.packer.pack(scored, request.packerConfig);
    const ordered = this.orderer.order(packed);
    this.traceLogger.logRetrieval(ordered.metadata);
    return ordered;
  }

  private async generateCandidates(request, scope): Promise<Candidate[]> {
    const results = await Promise.all(
      this.sources.map(source => source.generate({ ...request, scope }))
    );
    return results.flat();
  }
}
```

**New MCP tools:** `memory.pack_context`, `memory.log_action`, `memory.inspect`

**Integration test:** End-to-end: ingest memories → log session actions → call `pack_context` → verify ordered output with footer and trace logged.

## Phase 2: Graph Layer + Convention Adapters

Status: Partially complete. A community-safe v1 graph + convention layer is shipped; hydration/cost routing and the richer symbol-graph design remain open.

Duration: 2-3 weeks
Dependencies: Phase 1 complete (interface contracts)
Multi-agent: 4 parallel workstreams

### Workstream 2A: Incremental File/Symbol Graph

Current implementation note:
- Shipped as a SQLite-backed file graph with incremental rebuilds and regex-based language parsing for common code files.
- Not yet upgraded to tree-sitter, symbol nodes, or file-watcher driven refresh.

**New files:**
- `src/graph/parser.ts` -- tree-sitter wrappers for TypeScript, Python, Go, Rust, JavaScript
- `src/graph/graph-store.ts` -- SQLite-backed graph (nodes = files/symbols, edges = imports/calls/extends)
- `src/graph/incremental-indexer.ts` -- file-watcher-driven incremental updates

**Schema:**
```sql
CREATE TABLE graph_nodes (
  id TEXT PRIMARY KEY,
  node_type TEXT NOT NULL,      -- 'file', 'function', 'class', 'interface', 'variable'
  name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  line_start INTEGER,
  line_end INTEGER,
  content_hash TEXT,            -- for change detection
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE graph_edges (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES graph_nodes(id),
  target_id TEXT NOT NULL REFERENCES graph_nodes(id),
  edge_type TEXT NOT NULL,      -- 'imports', 'calls', 'extends', 'implements', 'uses'
  weight REAL DEFAULT 1.0,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_graph_nodes_path ON graph_nodes(file_path);
CREATE INDEX idx_graph_edges_source ON graph_edges(source_id);
CREATE INDEX idx_graph_edges_target ON graph_edges(target_id);
```

**Incremental strategy:**
1. On session start: scan all files, compare `content_hash` to stored. Only re-parse changed files.
2. Mid-session: watch for file-change events from MCP client hints or `memory.log_action` edit events. Re-parse those files only.
3. Cost: initial scan ~1-3s for 1000 files, incremental update ~50-200ms per changed file.

**Graph ranking:** PageRank on the edge graph, normalized to [0,1]. Files with many incoming edges (imported by many) rank higher. Updated after each incremental index.

### Workstream 2B: GraphSource

Current implementation note:
- Shipped with lexical seed matching, graph-rank signals, neighbor expansion, and prompt-ready file snippets.
- Not yet using file-level embeddings or explicit cross-source dedupe against memory candidates.

**Files:** `src/pipeline/sources/graph-source.ts`
**Implements:** `CandidateSource`
**Logic:**
1. Find files semantically similar to query (embedding search on file-level embeddings).
2. Expand neighbors: for each hit file, include files within 1-2 edge hops.
3. Convert to Candidates with `graphRank` from PageRank, `semanticSimilarity` from embedding search.
4. Dedup against candidates already in pool (from memory source).

**Test contract:** Given a graph where `auth.ts` imports `user-model.ts` and `session.ts`, a query about authentication returns all three with correct graph ranks.

### Workstream 2C: Convention Adapters

Current implementation note:
- Shipped for common markdown and plaintext agent/rules files.
- `.claude/settings.json` and broader convention families are still future work.

**Files:**
- `src/pipeline/conventions/adapter-interface.ts` -- `ConventionAdapter` interface
- `src/pipeline/conventions/claude-md-adapter.ts`
- `src/pipeline/conventions/codex-md-adapter.ts`
- `src/pipeline/conventions/cursorrules-adapter.ts`
- `src/pipeline/conventions/generic-adapter.ts` -- fallback for `agent.md`, `memory.md`, etc.
- `src/pipeline/conventions/convention-ingester.ts` -- scans project, runs adapters, produces Candidates
- `src/pipeline/sources/convention-source.ts` -- `CandidateSource` wrapper

**Adapter logic (example for CLAUDE.md):**

```typescript
class ClaudeMdAdapter implements ConventionAdapter {
  name = 'claude-md';
  filePatterns = ['CLAUDE.md', 'AGENTS.md', '.claude/settings.json'];

  parse(content: string, filePath: string): ConventionChunk[] {
    // Split by markdown headings
    // Classify each section: constraint, preference, workflow, context, policy
    // Assign priority based on keywords ("MUST", "NEVER" → high, "prefer" → medium)
    return chunks;
  }
}
```

**Deduplication:** When the same instruction appears in multiple convention files (e.g., "use TypeScript strict mode" in both `CLAUDE.md` and `.cursorrules`), store once with both provenance sources.

**Future-proofing:** Adding support for a new convention file = one new adapter file implementing `ConventionAdapter`. No changes to pipeline, scorer, packer, or orderer.

**Test contract:** Parse a `CLAUDE.md` with 5 sections, verify 5 `ConventionChunk` objects with correct `kind` and `priority`.

### Workstream 2D: Startup Hydration + Cost Router

Status: Complete

**Files:**
- `src/pipeline/hydrator.ts` -- warm caches and graph at session start
- `src/pipeline/cost-router.ts` -- decide local vs cloud per operation

**Implemented notes:**

- Hydration now runs lazily on the first `memory.pack_context` call for `project` or `session` scope.
- The hydrator warms graph state, convention cache, hot query embeddings, and recent session continuity stats before assembly.
- `memory.stats` now exposes both `hydration` and `routing` summaries for visibility.
- Routing keeps the existing `LLMClient` interface stable by inserting a `RoutedLLMClient` after provider selection.

**Hydration sequence:**
```
1. Load scope (detect project from CWD/git)
2. Load cached graph (if content hashes match, skip re-scan)
3. Warm embedding cache for top-K most-accessed chunks
4. Load convention files (re-ingest if changed)
5. Load session log from last session (for continuity)
Total target: < 2s for warm start, < 8s for cold start on 2000-file repo
```

**Cost router logic:**
```typescript
function routeOperation(op: OperationType, context: RouterContext): 'local' | 'cloud' {
  if (op === 'embedding') {
    // Local embeddings are 95%+ quality and free
    return 'local';
  }
  if (op === 'compression') {
    // Try local first, check fidelity
    if (context.lastFidelityScore !== undefined && context.lastFidelityScore >= 0.85) {
      return 'local';
    }
    // Fall back to cloud for quality
    return context.hasCloudApiKey ? 'cloud' : 'local';
  }
  if (op === 'question_generation') {
    // Fidelity validator questions -- cloud for accuracy
    return context.hasCloudApiKey ? 'cloud' : 'local';
  }
  return 'local';
}
```

## Phase 3: Feedback Loop + Dashboard

Status: Partially complete

Duration: 2-3 weeks
Dependencies: Phase 2 complete
Multi-agent: 3 parallel workstreams

### Workstream 3A: Trace Logger + Weight Learning

Status: Complete

**Files:** `src/pipeline/trace-logger.ts`, `src/pipeline/weight-learner.ts`

**Schema:**
```sql
CREATE TABLE retrieval_traces (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  project_id TEXT,
  query TEXT NOT NULL,
  task_type TEXT NOT NULL,
  packed_items TEXT NOT NULL,     -- JSON array of trace packed items with score + signals
  packed_files TEXT NOT NULL,     -- JSON array of source files represented in the pack
  total_tokens INTEGER NOT NULL,
  retrieval_latency_ms INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE trace_feedback (
  id TEXT PRIMARY KEY,
  trace_id TEXT NOT NULL UNIQUE REFERENCES retrieval_traces(id),
  outcome TEXT NOT NULL,          -- 'success', 'partial', 'miss'
  missed_files TEXT,              -- JSON array
  turns_to_complete INTEGER,
  quality_signal REAL,
  source TEXT NOT NULL,           -- 'explicit' | 'implicit'
  created_at TEXT NOT NULL
);
```

**Implicit feedback detection:**
- If `memory.log_action` records a file read that wasn't in the last pack → implicit miss.
- If the session completes in few turns → implicit success.
- Runtime now uses a lightweight heuristic for the second case: a quick `decision` action with an outcome can mark an implicit success for the latest unfed-back session trace.

**Weight update (EMA):**
```
alpha = 0.1

for each signal weight j:
  empirical_j = average successful packed signal profile
              + 0.5 * average partial packed signal profile
              - 0.5 * average missed packed signal profile

  empirical_j = max(0.05, empirical_j)    // floor to prevent zeroing

normalize empirical weights to sum to 1.0
w_j(t+1) = (1 - alpha) * w_j(t) + alpha * empirical_j
```

**Implemented notes:**

- Traces and feedback are now durable in SQLite via migration `005-trace-feedback.sql`.
- `memory.pack_context` persists trace records through `SqliteTraceLogger`, including packed-item signals and represented source files.
- `memory.evaluate_trace` records explicit success/partial/miss feedback and refreshes learned scorer weights immediately.
- `memory.log_action` now contributes two implicit signals: reading unpacked files marks an implicit miss, and a quick `decision` outcome can mark an implicit success.
- `TraceWeightLearner` recomputes per-task signal weights from persisted feedback with a conservative EMA and applies them through `AdaptiveScorer`.

### Workstream 3B: memory.inspect MCP Tool

Status: Complete

**Files:** `src/mcp/server.ts` (add tool), `src/pipeline/inspector.ts`

Seven views as specified in the interfaces section: summary, candidates, pack, traces, weights, graph, conventions.

**Implemented notes:**

- `memory.inspect` now exposes the seven planned views through MCP.
- `summary`, `candidates`, and `pack` read from the recorded context-assembly snapshots keyed by `traceId`.
- The runtime retains a recent in-memory history of assembly snapshots so users can inspect older packs, not just the latest one.
- Candidate and pack views now expose explicit explainability for selected and dropped items, including `budget`, `source_cap`, `diversity`, and `zero_tokens` outcomes.
- `graph` and `conventions` views can trigger lightweight project hydration so users can inspect current repo context on demand.

### Workstream 3C: Local Web Dashboard

**Files:** `src/dashboard/server.ts`, `src/dashboard/public/` (static HTML/JS)

Lightweight HTTP server (no framework, just `node:http`). Serves:
- Memory graph visualization (D3.js force-directed graph)
- Token budget waterfall chart per retrieval
- Weight drift line chart
- Convention file sync status table
- Session action timeline

Started optionally via `npm run dashboard` or `memory.dashboard` MCP tool.

**Status:** Partial (v1 shipped)

**Implemented notes:**

- Added `src/dashboard/server.ts` as a lightweight local HTTP server with JSON routes backed by `runtime.getStats()` and `runtime.inspect(...)`.
- Added packaged static assets under `src/dashboard/public/` and a build copy step so the dashboard runs from `dist/`.
- Added `npm run dashboard` as the community entrypoint.
- The current dashboard exposes runtime health, traces, pack detail, candidate detail, learned weights, repo graph state, and convention sync state.
- Added dashboard unit coverage and a built-output packaging smoke test.

**Remaining TODO for Workstream 3C:**

- [x] Local `node:http` dashboard server
- [x] Static packaged assets copied into `dist/src/dashboard/public`
- [x] `npm run dashboard` entrypoint
- [x] Runtime/trace/pack/candidate/weight/graph/convention views
- [ ] Session action timeline
- [ ] Decide whether a `memory.dashboard` MCP tool is worth shipping
- [ ] Upgrade the graph preview to a deeper interactive explorer only if community feedback justifies the added complexity

## Phase 4: Polish + Benchmarks

Status: Pending

Duration: 1-2 weeks
Dependencies: Phase 3 complete
Multi-agent: 3 parallel workstreams

### Workstream 4A: Memory Eviction Policy

Add eviction to the rebalancer. Chunks with `decayScore < 0.01` for 30+ days and `accessCount == 0` are archived (moved to a separate `archived_chunks` table, not deleted). Recoverable via `memory.inspect` view.

**Status:** Complete

**Implemented notes:**

- Added `archived_chunks` as a first-class SQLite table through migration `006-archive-memory-chunks.sql`.
- `memory.rebalance` now archives chunks when they have zero access, computed decay below `0.01`, and no activity for 30+ days.
- Archived chunks are removed from active memory and dropped from the in-memory/vector search path.
- `memory.stats` now reports `archivedChunkCount`.
- `memory.inspect` now exposes an `archived` view so evicted chunks remain visible after archive.

**Remaining TODO for Workstream 4A:**

- [x] Archive table and migration
- [x] Transactional store archive flow
- [x] Rebalancer archive policy
- [x] Remove archived ids from active vector search
- [x] `memory.inspect` archive visibility
- [ ] Optional restore/export workflow if community usage proves it is necessary

### Workstream 4B: Benchmark Harness

Automated comparison of baseline retrieval (current) vs pipeline retrieval on:

| Task Type | Metric | Target |
|---|---|---|
| Bug fix | Turns to resolution | < 5 |
| Cross-file debug | File-hit precision | > 80% |
| Architecture question | Answer specificity (manual) | > 4/5 |
| Follow-up task | Tokens sent | < 50% of baseline |
| Cold start | Time to first useful answer | < 30s |

Companion contract and example artifacts shipped:

- `docs/benchmark-harness.md`
- `benchmarks/fixtures/community-core-suite.example.json`
- `benchmarks/reports/sample-report.json`
- `src/benchmark/contracts.ts`
- `src/benchmark/runner.ts`
- `src/benchmark/report.ts`
- `src/benchmark/main.ts`

Shipped in the harness implementation:

- executable runner under `src/benchmark`
- repeatable synthetic fixture/bootstrap setup for isolated baseline vs pipeline runs
- Markdown export for PR-friendly summaries generated from the JSON report
- CLI entrypoint via `npm run benchmark`

Current hardening limits:

- `turnsToResolution` and `answerSpecificity` remain manual-review metrics in this runner version
- fixtures are synthetic and generated from suite metadata, so the harness is best treated as a regression harness rather than a public leaderboard

### Workstream 4C: Documentation

- Update `README.md` with pipeline architecture
- Update `docs/centralized-memory-token-management.md` with new MCP tools
- Write `docs/convention-adapters.md` with instructions for adding new adapters
- Write `docs/scoring-and-weights.md` explaining the math

## Phase 5: Dashboard Redesign

Status: Planning
Duration: 1-2 weeks
Dependencies: Phase 3C v1 (shipped), existing API routes
Multi-agent: 6 parallel workstreams after tab shell contracts merge

### Problem Statement

The v1 dashboard is organized by system component (Runtime Health, Traces, Weights, Graph + Conventions). This answers "what are the system internals?" but users need answers to:

1. **"What does it know about my project?"** -- readable summaries, not chunk counts
2. **"What will it pack for this query?"** -- simulated retrieval, not empty trace tables
3. **"What's fresh vs stale?"** -- actionable health signals with pin/archive/refresh actions
4. **"What happened?"** -- chronological timeline, not abstract tables

Specific v1 problems identified:
- Graph visualization shows floating blobs with all ranks at 1.00 and no visible edges
- Symbol dumps in UPPERCASE are noise, not signal
- Weight table shows 5x5 grid of zeros when no drift has occurred
- Empty states provide no guidance on what to do next
- No interactivity beyond Refresh button
- No simulated retrieval ("Try It") capability

### Architecture: Tab-Based User-Question Layout

```
┌─────────────────────────────────────────────────────────────┐
│  Unified Context Pipeline              [Refresh] [Dev View] │
│  ─────────────────────────────────────────────────────────── │
│  ┌────────────┬──────────┬──────────┬───────────┐          │
│  │ Knowledge  │  Try It  │  Health  │ Activity  │          │
│  │  (active)  │          │          │           │          │
│  └────────────┴──────────┴──────────┴───────────┘          │
│                                                             │
│  ┌─────────────────────────────────────────────────────┐   │
│  │                                                     │   │
│  │              Tab content renders here               │   │
│  │              (one module per tab)                    │   │
│  │                                                     │   │
│  └─────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

Each tab is an independent JS module that:
- Fetches its own data from dedicated API endpoints
- Renders into a single container element
- Has no dependencies on other tab modules
- Can be developed and tested by a separate agent

The Developer View toggle preserves the current v1 layout for pipeline debugging.

### Tab Specifications

#### Knowledge Tab -- "What does the system know?"

Renders a human-readable project briefing:

```
PROJECT: {projectId}
Provider: {llmProvider} | {totalChunks} memories | {graphNodeCount} files

WHAT THE SYSTEM REMEMBERS
▸ Architecture
  {grouped memory summaries by cluster, rendered as readable paragraphs}

▸ Conventions (from {conventionFileCount} files)
  • "{high-priority rule 1}"
  • "{high-priority rule 2}"
  {n} more rules...

▸ Key Files (by structural importance)
  {file1} ━━━━━━━━━━━ hub ({depCount} deps)
  {file2} ━━━━━━━━━  {depCount} deps
  ...
  [show all {total} files →]

▸ Decisions Stored
  {decision summaries or "none yet"}
```

Key changes from v1:
- Memories shown as readable summaries grouped by `cluster`, not raw chunk IDs
- Convention rules rendered as human sentences sorted by priority
- Graph shown as ranked horizontal bars with dependency counts, not SVG blobs
- Symbols hidden by default behind expandable sections

**Data source:** Combines `/api/summary`, `/api/graph`, `/api/conventions` with client-side grouping and formatting.

**New route:** `GET /api/knowledge` -- aggregates summary stats, top memories grouped by cluster with readable content previews, convention rules sorted by priority, and top graph files with dependency counts. Built by `src/dashboard/knowledge-builder.ts`.

#### Try It Tab -- "What will it pack?"

Provides simulated retrieval without running a real session:

```
TRY A QUERY
┌──────────────────────────────────────────┐
│ {editable query text}                    │
└──────────────────────────────────────────┘

Task: [{taskType} ▾]  Budget: [{tokenBudget} ◀━━▶]

[Pack Context]

WHAT WOULD BE PACKED          {used} / {budget} tokens
Position  Source     Score  Tokens  Why
────────────────────────────────────────────
1 (top)   memory    0.91   420     semantic match
2         graph     0.85   380     hub file
3         graph     0.78   290     1-hop neighbor
...

DROPPED ({count} candidates)
────────────────────────────────────────────
graph     0.42   520   over source budget
memory    0.38   180   too similar to #1
...
```

This is the highest-value missing feature. It lets users:
- Test what the system would pack before using it in a real session
- Compare different task types and budgets
- Build trust by verifying the system finds the right files
- Debug packing issues without burning API tokens

**New route:** `POST /api/simulate` -- accepts `{ query, taskType?, tokenBudget? }`, runs the full `ContextAssembler.assemble()` pipeline with `dryRun: true` (no trace logged, no side effects), returns the packed items and dropped candidates with scores and reasons. Built by `src/dashboard/simulate-handler.ts`.

**Backend change:** `ContextAssembler` needs a `dryRun` option that assembles the pack without logging a trace. The assembler already has all the machinery; this just skips `traceLogger.logRetrieval()`.

#### Health Tab -- "What's fresh vs stale?"

Replaces raw stats with actionable health signals:

```
MEMORY HEALTH

Freshness
████████████░░░░░░░░  {fresh}/{total} memories are fresh

⚠ {count} items may need attention:
┌──────────────────────────────────────────┐
│ "{topic}"                                │
│  Last accessed: {n} days ago             │
│  Decay score: {current} (was {peak})     │
│  [Pin] [Archive] [Refresh]               │
└──────────────────────────────────────────┘

Compression
●●●●○  {compressed}/{total} compressed | {pending} pending | {failed} failed

Fidelity Scores
{chunk}: {score} ━━━━━━━━━━ {quality label}
...

Graph Freshness
Last scanned: {ago} | {nodeCount} files | {staleCount} stale
```

Key changes from v1:
- Freshness as a progress bar, not raw decay numbers
- Flagged items with action buttons (Pin, Archive, Refresh)
- Fidelity scores as quality bars with labels (excellent/good/borderline)
- Compression shown as progress dots, not a count

**New route:** `GET /api/memory-health` -- returns freshness metrics (counts by decay threshold bands), flagged items (low decay + low access), compression status breakdown, fidelity scores per chunk, and graph staleness. Built by `src/dashboard/health-builder.ts`.

**New routes for actions:**
- `POST /api/memory-health/pin` -- pins a chunk (sets `decayScore` floor to 1.0, prevents eviction)
- `POST /api/memory-health/archive` -- archives a chunk immediately
- `POST /api/memory-health/refresh` -- triggers re-ingestion of a chunk's source

**Backend change:** `MemoryStore` needs a `pinChunk(id)` method that sets a `pinned` flag preventing decay and eviction. Migration adds `pinned INTEGER DEFAULT 0` to `memory_chunks`.

#### Activity Tab -- "What happened?"

Moves the current trace/weight views into a chronological timeline:

```
RECENT ACTIVITY

Timeline
─── today ───────────────────────────────
{time}  Ingested agent.md (69 chunks)
{time}  Graph indexed 149 files
{time}  Session started (project detected)

Pack History ({count} retrievals)
{existing trace table, moved here}

Weight Drift
{existing weight chart/table, shown only when drift > 0}
{or: "No drift yet (using default profiles)."}
```

Key changes from v1:
- Chronological timeline at the top showing session actions
- Empty states explain what the section does and link to how to trigger it
- Weight section hidden or collapsed when all drift values are zero
- Pack history preserves existing trace detail and candidate detail drill-down

**Data source:** Reuses existing `/api/traces`, `/api/weights`, `/api/pack`, `/api/candidates` routes. Adds timeline data from session actions.

**New route:** `GET /api/timeline` -- returns recent session actions (from `session_actions` table) and system events (ingestion, compression, rebalance) in chronological order. Built by `src/dashboard/timeline-builder.ts`.

### Workstream Breakdown (Multi-Agent)

#### 5.0: Tab Shell + Contracts (serial, 1 day)

One agent creates the structural foundation. All tab agents build against it.

**Files created:**
- `src/dashboard/public/index-v2.html` -- new tab-based HTML shell
- `src/dashboard/public/app-shell.js` -- tab switching logic, shared utilities (extracted from current `app.js`), module loader
- `src/dashboard/public/styles-v2.css` -- tab navigation styles, shared component styles

**Contract:** Each tab module exports a single `render(container, data)` function. The shell calls `render` when a tab becomes active. Tabs fetch their own data.

**Developer View toggle:** A `[Dev View]` button in the header swaps between v2 tabs and the original v1 layout (loaded from current `app.js`).

**Why serial:** This defines the HTML structure, tab switching API, and shared CSS that all tab agents need. Takes ~1 day. All other workstreams start after this merges.

#### 5A: Knowledge Tab (parallel after 5.0)

**Files created:**
- `src/dashboard/public/app-knowledge.js` -- Knowledge tab rendering
- `src/dashboard/knowledge-builder.ts` -- `/api/knowledge` route handler

**No files shared with other workstreams.** Reads from existing `runtime.inspect()` and `runtime.getStats()`.

**Test contract:**
1. Given 5 memory chunks across 2 clusters, renders grouped summaries.
2. Given 10 convention chunks, renders top-priority rules as readable sentences.
3. Given graph data with varying ranks, renders sorted horizontal bars, not SVG blobs.
4. Given zero data, renders helpful empty state: "No memories stored yet. Use memory.ingest_* to add project knowledge."

#### 5B: Try It Tab (parallel after 5.0)

**Files created:**
- `src/dashboard/public/app-tryit.js` -- Try It tab rendering + query input + results
- `src/dashboard/simulate-handler.ts` -- `/api/simulate` route handler

**Backend dependency:** `ContextAssembler` needs a `dryRun` flag. This can be added as a one-line change:

```typescript
// In context-assembler.ts, assemble():
if (!request.dryRun) {
  this.traceLogger.logRetrieval(ordered.metadata);
}
```

The simulate handler creates a `SourceRequest` from the query params and calls `assembler.assemble({ ...request, dryRun: true })`.

**Test contract:**
1. Submitting a query returns scored candidates with positions and reasons.
2. Changing task type changes candidate ordering.
3. Changing budget changes which candidates fit.
4. Simulation does not create a trace record.

#### 5C: Health Tab (parallel after 5.0)

**Files created:**
- `src/dashboard/public/app-health.js` -- Health tab rendering
- `src/dashboard/health-builder.ts` -- `/api/memory-health` route handler

**Backend dependency:** `MemoryStore` needs `pinChunk(id)` method. Migration `007-add-pinned-field.sql` adds `pinned` column.

**Test contract:**
1. Given chunks with varying decay scores, renders freshness bar accurately.
2. Given 2 chunks with decay < 0.1, flags them with "needs attention" styling.
3. Pin action calls `/api/memory-health/pin` and updates UI.
4. Archive action calls `/api/memory-health/archive` and removes item from active list.

#### 5D: Activity Tab (parallel after 5.0)

**Files created:**
- `src/dashboard/public/app-activity.js` -- Activity tab rendering
- `src/dashboard/timeline-builder.ts` -- `/api/timeline` route handler

**No files shared with other workstreams.** Reuses existing trace/weight API routes. Relocates rendering logic from current `app.js` render functions into the new module with layout changes (timeline at top, collapsible weight section).

**Test contract:**
1. Given 5 session actions, renders chronological timeline with timestamps.
2. Trace table preserves Inspect button drill-down into pack/candidate detail.
3. When all weight drifts are 0.00, weight section shows "No drift yet" instead of a table of zeros.

#### 5E: Developer View Toggle (parallel after 5.0)

**Files created:**
- `src/dashboard/public/app-devview.js` -- wraps current `app.js` render functions for the toggle

**Logic:** When user clicks `[Dev View]`, hide tab container, show a `#devview-container` div, and call the original v1 render functions against the existing API payload. The current `app.js` render functions are extracted into importable helpers.

This is the lowest-effort workstream -- it preserves the existing view behind a toggle for pipeline debugging.

**Test contract:** Toggle switches between v2 tabs and v1 layout without page reload.

#### 5F: Integration + CSS + Server Routes (after 5A-5E merge)

One integration agent:

1. Updates `src/dashboard/server.ts` with new routes:
   - `GET /api/knowledge`
   - `POST /api/simulate`
   - `GET /api/memory-health`
   - `POST /api/memory-health/pin`
   - `POST /api/memory-health/archive`
   - `POST /api/memory-health/refresh`
   - `GET /api/timeline`

2. Finalizes `styles-v2.css` with tab-specific styles from each workstream.

3. Switches `index.html` to serve `index-v2.html` (or replaces inline).

4. Runs full test suite: unit tests for new builders, contract tests for new routes, visual check of all four tabs.

5. Adds `contentTypeFor` handling for any new static assets.

**Test contract:** End-to-end: start dashboard → all four tabs render → Try It simulation returns results → Health pin action succeeds → Activity timeline shows events → Dev View toggle works.

### Workstream Independence Matrix (Phase 5)

```
Phase 5:  5.0 (shell + contracts) ──► 5A (Knowledge)  ──┐
                                      5B (Try It)      ──┤
                                      5C (Health)       ──┼── all independent
                                      5D (Activity)     ──┤
                                      5E (Dev Toggle)   ──┘
                                                          │
                                                          └──► 5F Integration
```

File isolation guarantee:

| Workstream | New JS module | New backend file | Shared file edits |
|---|---|---|---|
| 5.0 | `app-shell.js` | -- | `index.html` (rewrite) |
| 5A | `app-knowledge.js` | `knowledge-builder.ts` | none |
| 5B | `app-tryit.js` | `simulate-handler.ts` | `context-assembler.ts` (1-line dryRun) |
| 5C | `app-health.js` | `health-builder.ts` | `memory-store.ts` (add pinChunk) |
| 5D | `app-activity.js` | `timeline-builder.ts` | none |
| 5E | `app-devview.js` | -- | none |
| 5F | -- | -- | `server.ts` (add routes), `styles.css` (merge) |

Only 5B and 5C touch existing source files, and they modify different files. No conflicts.

## Cost Projections

### API cost per session (estimated)

| Phase | Avg Turns | Avg Tokens Sent | Estimated Cost | Savings vs Baseline |
|---|---|---|---|---|
| Baseline (no memory) | ~15 | ~120K | ~$0.45 | -- |
| Phase 0-1 (core pipeline) | ~10 | ~80K | ~$0.30 | ~33% |
| Phase 2 (graph + conventions) | ~6 | ~50K | ~$0.20 | ~55% |
| Phase 3-4 (full system) | ~4 | ~35K | ~$0.15 | ~67% |

### Local compute costs

| Operation | Method | Latency | Cost |
|---|---|---|---|
| Embedding | Ollama nomic-embed-text | ~0.5ms/chunk | $0 |
| Compression | Ollama llama3.2 | ~2-5s/chunk | $0 |
| Graph indexing | tree-sitter | ~1-3ms/file | $0 |
| SQLite storage | Local disk | ~0.1ms/query | $0 |
| Graph scan (cold, 2000 files) | tree-sitter | ~3-5s total | $0 |
| Graph scan (incremental, 10 files) | tree-sitter | ~50ms total | $0 |

### Cloud fallback costs (when local quality insufficient)

| Operation | Method | Cost per Unit |
|---|---|---|
| Embedding | OpenAI text-embedding-3-small | ~$0.00002/chunk |
| Compression | Claude Haiku | ~$0.003/chunk |
| Fidelity validation | Claude Haiku | ~$0.005/chunk |

## Multi-Agent Implementation Guide

### Workstream Independence Matrix

```
Phase 0:  0A ──┐
          0B ──┼── all independent, no shared files
          0C ──┤
          0D ──┘

Phase 1:  1.0 (contracts) ──► 1A ──┐
                              1B ──┼── all independent after contracts
                              1C ──┤
                              1D ──┤
                              1E ──┘
                                   └──► Integration (context-assembler.ts)

Phase 2:  2A ──┐
          2B ──┼── all independent
          2C ──┤
          2D ──┘
               └──► Integration (register new sources)

Phase 3:  3A ──┐
          3B ──┼── all independent
          3C ──┘

Phase 5:  5.0 (shell) ──► 5A ──┐
                          5B ──┼── all independent after shell
                          5C ──┤
                          5D ──┤
                          5E ──┘
                               └──► 5F Integration (routes, CSS, tests)
```

### Rules for Multi-Agent Work

1. **Contract first.** Step 1.0 merges the interface file (`src/pipeline/types.ts`) before any workstream starts. All agents implement against those types.

2. **File isolation.** Each workstream creates new files in its own directory. No two agents edit the same file in the same phase. The integration step (one agent) wires them together.

3. **Test contracts.** Each workstream has a test contract in the plan. The workstream is complete when its tests pass. Integration tests run after assembly.

4. **Branch strategy.** Each workstream gets a branch: `phase-0/wire-fidelity`, `phase-1/memory-source`, etc. Integration agent merges all workstream branches, resolves any interface mismatches, and runs the full suite.

5. **No shared state assumptions.** Sources don't know about each other. The scorer doesn't know which sources exist. The packer doesn't know about scoring logic. Each component depends only on the interface contracts.

## Relationship to the Review Document

This plan does not deviate from `docs/hybrid-memory-graph-context-review.md`. It completes it by:

1. **Unifying items 1-4** into one pipeline instead of four sequential features.
2. **Adding scoping** so retrieval works across multiple projects.
3. **Adding convention file adapters** for the agent.md/CLAUDE.md ecosystem.
4. **Closing the feedback loop** with trace logging and EMA weight learning.
5. **Promoting visibility** from rank #8 to a core concern.
6. **Fixing existing bugs** (fidelity validator not wired in, synthetic embeddings, hardcoded weights).
7. **Including diversity-aware packing** from day one instead of deferring to v2.

The document's math model, utility function, budget objective, ordering rule, and validation plan are all preserved. The interfaces (`pack_context`, `retrieve_hybrid`, `log_session_action`, `evaluate_trace`) map directly to the pipeline's MCP tools.
