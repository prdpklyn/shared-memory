# Hybrid Memory + Graph Context Review

Reviewed on 2026-03-21 against:

- Local repo: `llm-token-memory-optimization` at `115a676`
- External repo: [kunal12203/Codex-CLI-Compact](https://github.com/kunal12203/Codex-CLI-Compact)

This review argues for a hybrid architecture rather than a winner-take-all choice. `llm-token-memory-optimization` is the stronger memory plane. `Codex-CLI-Compact` is the stronger repo-context plane. The best system for coding agents combines persistent long-term memory, repository graph retrieval, pre-injected task packs, and token-budget optimization.

## 1. Comparison And Synergies

### What `llm-token-memory-optimization` already does well

The local repo is already a solid memory system:

- Typed memory ingestion across profile, project, conversation, and knowledge paths, exposed through typed MCP tools in `src/mcp/server.ts`.
- Compression is structured rather than ad hoc: `src/compression/compression-worker.ts` uses an explicit state machine and retry model, while `src/compression/fidelity-validator.ts` already defines a retrieval-style QA fidelity check.
- Retrieval is budget-aware and deterministic: `src/retrieval/relevance-scorer.ts` currently uses `0.7 * embeddingSimilarity + 0.3 * accessWeight`, then applies a token-bounded `topK` selector.
- Tier-2 retrieval is gated by semantic similarity to Tier-0 topics in `src/retrieval/tier-zero-filter.ts`, which currently uses a fixed `0.3` threshold.
- Memory maintenance is mathematically simple and robust: `src/rebalancer/decay-function.ts` uses exponential decay `accessCount * exp(-lambda * elapsedDays)` with safety guards and a floor score.
- The MCP layer is better than most research prototypes on operational safety: typed schemas, bounded payloads, sanitized errors, and multi-client deployment are already documented in `docs/centralized-memory-token-management.md`.

In short, this repo already has the ingredients for a robust long-term memory substrate. Its main weakness is not memory quality. Its weakness is that it does not yet understand repository structure well enough before retrieval and does not pre-pack context before the model starts reasoning.

### What `Codex-CLI-Compact` already does well

Dual-Graph is strongest where the local repo is weakest:

- It is graph-first. The README says it scans files, symbols, and imports, then ranks relevant files and packs them into the prompt before the assistant starts reasoning.
- It optimizes turn count and exploration overhead. The Codex policy in `CODEX.md` forces a strict order: `graph_continue`, then `graph_scan` when needed, then `recommended_files`, then very limited fallback exploration.
- It has explicit context layering with `PROJECT_CONTEXT.md`, `SESSION_CONTEXT.md`, and domain packs under `.dual-graph-context/packs/`.
- It remembers developer activity across turns with `.dual-graph/chat_action_graph.json` and stores durable cross-session facts in `.dual-graph/context-store.json`.
- It adds token and session observability with a token counter dashboard and live session stats.

The strongest evidence is its own benchmark narrative, which should be treated as directional rather than independently verified:

- The public README claims average cost dropped from `$0.46` to `$0.27`, average turns from `16.8` to `10.3`, and average response time from `186s` to `134s`.
- The benchmark report says pre-injection moves graph retrieval before the assistant starts, packs structured markdown in about `74ms` on average for one run, and reduced total cost from `$2.96` to `$1.83` on a 15-prompt comparison.
- The same report claims a later challenge benchmark reduced average cost from `$0.4880` to `$0.2678`, average turns from `11.7` to `3.5`, and improved average quality from `76.6/100` to `86.6/100`.

### Where each repo is weaker

`llm-token-memory-optimization` gaps:

- Retrieval is currently static. The `0.7/0.3` scoring rule, fixed Tier-2 threshold, and greedy `topK` are reliable but not adaptive.
- There is no repo graph, symbol graph, or file-neighbor notion in retrieval.
- Compression fidelity is measured, but not yet used as a promotion gate or rollback condition.
- Startup hydration is still a documented follow-up risk in `docs/architecture-log.md`.
- Session memory exists as conversation summaries, but not as a fine-grained action graph of reads, edits, and decisions.

`Codex-CLI-Compact` gaps:

- It looks much more like a retrieval and workflow layer than a durable memory platform.
- The public materials emphasize prompt packing and workflow rules more than typed persistent memory contracts.
- It appears to rely heavily on local JSON stores and policy conventions, which is lighter weight but less rigorous than the local repo's typed storage and MCP boundary model.
- Its benchmark claims are useful, but they come from the project itself and are not independently reproduced here.

### Combined architecture recommendation

The best combined architecture is:

1. Use a graph retriever to identify files, symbols, neighbors, and likely dependency paths before the model reasons.
2. Pull persistent memory from the central store: decisions, project state, prior fixes, reusable patterns, and conversation summaries.
3. Build a pre-injected context pack that mixes graph-selected code context with memory-selected narrative context.
4. Optimize the final pack against a token budget rather than using fixed `topK` plus static thresholds.
5. Update both systems after the turn: session action graph for short-horizon behavior, and central memory for durable cross-session knowledge.

That combination gives the model the right code fast, preserves what was learned last week, and avoids wasting tokens on rediscovery.

### Evidence base

Primary sources used for this review:

- Local implementation evidence from `src/retrieval/relevance-scorer.ts`, `src/retrieval/tier-zero-filter.ts`, `src/rebalancer/decay-function.ts`, `src/compression/fidelity-validator.ts`, and `docs/centralized-memory-token-management.md`
- Public Dual-Graph docs and benchmarks:
  - [README](https://github.com/kunal12203/Codex-CLI-Compact)
  - [CODEX.md](https://github.com/kunal12203/Codex-CLI-Compact/blob/main/CODEX.md)
- Research papers:
  - [MemGPT: Towards LLMs as Operating Systems](https://arxiv.org/abs/2310.08560)
  - [Augmenting Language Models with Long-Term Memory](https://arxiv.org/abs/2306.07174)
  - [Lost in the Middle: How Language Models Use Long Contexts](https://arxiv.org/abs/2307.03172)
  - [Retrieval-Augmented Generation for Large Language Models: A Survey](https://arxiv.org/abs/2312.10997)
  - [ReACC: A Retrieval-Augmented Code Completion Framework](https://arxiv.org/abs/2203.07722)
  - [GraphCoder: Enhancing Repository-Level Code Completion via Code Context Graph-based Retrieval and Language Model](https://arxiv.org/abs/2406.07003)
  - [G-Retriever](https://arxiv.org/abs/2402.07630)
  - [Memorizing Transformers](https://arxiv.org/abs/2203.08913)

## 2. Math-Backed Design Model

### Retrieval utility model

Treat every candidate context item `i` as one of:

- a memory chunk
- a file or symbol
- a session action record
- a project or domain pack
- a graph edge bundle or dependency explanation

Define its utility as:

`U_i = a*semantic_similarity + b*task_relevance + c*recency + d*access_signal + e*graph_centrality + f*decision_value - g*redundancy`

Where:

- `semantic_similarity` measures embedding or lexical alignment to the current query
- `task_relevance` captures query-class fit such as bug fix, architecture review, or dependency trace
- `recency` reflects freshness, especially for active workstreams
- `access_signal` reflects historical usefulness, extending the current decay/access model
- `graph_centrality` rewards structurally important files, symbols, or dependency bridges
- `decision_value` rewards durable facts such as prior design decisions and known pitfalls
- `redundancy` penalizes duplicates and near-duplicates so the pack does not waste budget

This is the cleanest way to merge the two repos. The local repo already has `semantic_similarity`, `access_signal`, and `recency` proxies. Dual-Graph contributes `graph_centrality`, task-local context, and session-level state. The missing piece is making all of them explicit in one optimizer.

### Budgeted selection objective

Select context under a token budget `B`:

`maximize Σ U_i  subject to Σ tokens_i <= B`

This is better than current static heuristics because:

- `Lost in the Middle` shows that simply giving the model more context is not enough if the important evidence is buried.
- `ReACC`, `GraphCoder`, and `G-Retriever` all support the idea that structured retrieval beats naive long-context stuffing.
- `MemGPT`, `LongMem`, and `Memorizing Transformers` support explicit external memory rather than assuming the context window alone is enough.

### Practical selector

For v1:

- Use a greedy knapsack-style selector based on `U_i / tokens_i`
- Reserve soft per-source budgets so the pack is not dominated by one source:
  - graph-selected code snippets
  - persistent memory chunks
  - session/context pack summaries
  - evidence or edge bundles
- Dedupe aggressively before selection using lexical overlap and embedding similarity

For v2:

- Upgrade to a submodular selector with diminishing returns
- Model redundancy directly:
`F(S) = Σ U_i - lambda * redundancy(S)`
- Use this when retrieval quality, not compute simplicity, becomes the main bottleneck

### Adaptive scoring policy

Replace the current fixed retrieval heuristics with a time- and task-aware score:

`score_i(t) = w1*sim + w2*decay + w3*session_bias + w4*graph_score`

Interpretation:

- `sim` is semantic similarity
- `decay` is the existing long-term usefulness signal
- `session_bias` rewards files and facts touched in the current or recent sessions
- `graph_score` rewards structural importance and path relevance in the repository graph

Recommended behavior:

- For bug fixing and dependency tracing, raise `w4`
- For follow-up work on an active task, raise `w3`
- For reusable long-term knowledge such as architecture or project conventions, raise `w2`
- For broad search or cold-start queries, start with higher `w1`

### Ordering rule inside the final pack

Because middle placement is risky in long contexts, do not just select context. Order it:

1. Put the shortest high-utility task summary at the top.
2. Put the highest-signal code and decision evidence next.
3. Put lower-priority supporting material later.
4. Avoid burying the most important evidence in the middle.

This is a direct response to the `Lost in the Middle` result and is one reason pre-injection can outperform tool-heavy multi-turn exploration.

### Repo-first interfaces to evaluate

Recommended public interfaces:

- `memory.pack_context({ query, tokenBudget, mode, includeSessionContext, includeProjectContext })`
- `memory.retrieve_hybrid({ query, tokenBudget, graphDepth, maxFiles, maxMemories })`
- `memory.log_session_action({ actionType, files, topic, importance, outcome })`
- `memory.evaluate_trace({ traceId, taskType, answerQuality?, tokenCost?, latencyMs? })`

Recommended memory metadata expansion:

- `utilityScore`
- `graphCentrality`
- `sessionWeight`
- `decisionWeight`
- `lastTurnUsed`
- `sourceFiles`

These additions would let the local repo remain the system of record while borrowing the strongest workflow ideas from Dual-Graph.

## 3. Top 5 Shortlist

### 1. Hybrid pre-injection + persistent memory + graph retrieval

User pain it fixes:

- Too many turns spent rediscovering code structure
- Poor continuity across sessions
- Large prompts that still miss the right evidence

Why this is the best synergy:

- Dual-Graph contributes graph-driven candidate selection and pre-injection.
- The local repo contributes durable memory, typed MCP access, and token-aware storage.

Math and research basis:

- Use the utility-per-token objective for final pack assembly.
- Use `Lost in the Middle` to justify deliberate ordering.
- Use `MemGPT`, `LongMem`, and `Memorizing Transformers` to justify explicit memory tiers.
- Use `GraphCoder` and `ReACC` to justify repository-aware retrieval.

Expected effect:

- Lowest overhead for common coding tasks
- Better context quality on cross-file work
- Faster first useful answer
- Higher accuracy from combining short-horizon repo context with long-horizon memory

### 2. Utility-per-token budget optimizer

User pain it fixes:

- Token budgets are spent on verbose but low-value context
- Static `topK` selection over-selects large chunks and under-selects concise high-signal evidence

Why this is the best synergy:

- The local repo already has token counting and bounded retrieval.
- Dual-Graph already treats context as a packable asset.
- The optimizer is the missing bridge between them.

Math and research basis:

- `maximize Σ U_i subject to Σ tokens_i <= B`
- Start with greedy knapsack.
- Upgrade to submodular selection when redundancy dominates.

Expected effect:

- Lower prompt overhead
- More stable quality at fixed budget
- Better speed from smaller packs
- Better accuracy from higher signal density

### 3. Session action graph + durable context store

User pain it fixes:

- The assistant forgets which files were already explored
- Repeated turns redo the same discovery work
- Decisions and blockers are easy to lose across sessions

Why this is the best synergy:

- Dual-Graph already models reads, edits, queries, and decisions.
- The local repo already has a durable memory store and conversation summaries.
- Together they separate short-horizon operational memory from long-horizon durable memory.

Math and research basis:

- Add `session_bias` and `decision_value` to scoring.
- Use session traces as implicit relevance feedback to improve `U_i`.

Expected effect:

- Fewer duplicate turns
- Better continuity after interruptions
- Faster follow-up work
- Higher accuracy on ongoing tasks because recent edits and prior decisions stay visible

### 4. Layered context packs

User pain it fixes:

- Stable project facts get mixed with temporary task details
- The assistant asks for broad context instead of missing specifics
- Important constraints are rediscovered rather than reused

Why this is the best synergy:

- Dual-Graph's `PROJECT_CONTEXT`, `SESSION_CONTEXT`, and domain packs are a clean UX pattern.
- The local repo can persist, version, and retrieve those layers through central memory.

Math and research basis:

- Treat packs as candidate items with high `decision_value`.
- Keep them concise so they have excellent `U_i / tokens_i`.

Expected effect:

- Lower setup overhead per task
- Better consistency with project constraints
- Faster onboarding into new workstreams
- Better answer quality because the assistant starts with the right invariants

### 5. Fidelity-guarded compression with rollback

User pain it fixes:

- Memory compression can silently lose details that matter later
- Bad summaries save tokens now but cost accuracy later

Why this is the best synergy:

- The local repo already has a fidelity validator and calibration tests.
- Dual-Graph's pre-injection gains are strongest when summaries are trustworthy and dense.

Math and research basis:

- Compression should only be accepted if its expected future utility remains above threshold.
- Use the validator score as a hard gate or as a penalty term inside `U_i`.

Expected effect:

- Slightly more write-path work
- Much more robust memory quality
- Better downstream retrieval accuracy
- Lower contradiction and omission risk over long sessions

## 4. Ranked Top 10

Balanced score:

`Overall = (Effectiveness + EaseOfUse + Robustness) / 3`

Tie-break order:

1. Effectiveness
2. Robustness
3. Ease of Use


| Rank | Option                                                     | Effectiveness | Ease of Use | Robustness | Overall |
| ---- | ---------------------------------------------------------- | ------------- | ----------- | ---------- | ------- |
| 1    | Hybrid pre-injection + persistent memory + graph retrieval | 5             | 4           | 5          | 4.7     |
| 2    | Utility-per-token budget optimizer                         | 5             | 4           | 4          | 4.3     |
| 3    | Session action graph + durable context store               | 4             | 4           | 5          | 4.3     |
| 4    | Layered context packs                                      | 4             | 5           | 4          | 4.3     |
| 5    | Fidelity-guarded compression with rollback                 | 4             | 3           | 5          | 4.0     |
| 6    | Startup hydration + aggressive caching                     | 3             | 5           | 4          | 4.0     |
| 7    | Adaptive retrieval policy router                           | 4             | 3           | 4          | 3.7     |
| 8    | Live observability + benchmark harness                     | 3             | 4           | 4          | 3.7     |
| 9    | Centrality-aware rebalance and eviction                    | 4             | 2           | 4          | 3.3     |
| 10   | Query decomposition + multi-hop graph retrieval            | 4             | 2           | 3          | 3.0     |


### Recommendation notes

1. Hybrid pre-injection + persistent memory + graph retrieval
  Build this first because it attacks the main failure mode directly: too much exploration and too little continuity.
2. Utility-per-token budget optimizer
  Add this early because it upgrades almost every retrieval path without requiring a full graph implementation first.
3. Session action graph + durable context store
  Implement this as the short-horizon memory layer that keeps the assistant from repeating itself.
4. Layered context packs
  This is the easiest high-leverage UX win and should be introduced even before the graph layer is fully mature.
5. Fidelity-guarded compression with rollback
  Make compression safe before scaling memory aggressively.
6. Startup hydration + aggressive caching
  Do this once hybrid retrieval exists so cold starts do not erase its gains.
7. Adaptive retrieval policy router
  Add this after core retrieval modes exist, otherwise routing logic becomes premature abstraction.
8. Live observability + benchmark harness
  Use this to tune weights, detect regressions, and keep the system honest.
9. Centrality-aware rebalance and eviction
  Add this after graph signals are available, because it depends on structural importance features.
10. Query decomposition + multi-hop graph retrieval
  Save this for later because it is powerful on complex prompts but harder to make cheap and robust.

### Validation plan

Compare baseline retrieval against hybrid retrieval on:

- bug fixing
- cross-file debugging
- dependency tracing
- architecture questions
- test generation
- migration and design prompts

Measure:

- tokens sent
- turns to completion
- retrieval latency
- wall time
- file-hit precision
- specificity of answers
- compression fidelity
- contradiction rate

Include these robustness scenarios:

- stale embeddings
- cold start after restart
- large repo with many irrelevant files
- relevant evidence landing in the middle of a long context
- repeated session after prior edits and decisions
- graph missing or graph retrieval returning low confidence

### Assumptions

- Scope is a hybrid roadmap: mostly repo-implementable improvements plus a few broader workflow ideas.
- Ranking is balanced across effectiveness, ease of use, and robustness.
- Dual-Graph benchmark claims are useful directional evidence, not independently reproduced results.
- No code changes were made to implement the runtime ideas in this document. This file is the review and recommendation deliverable.

