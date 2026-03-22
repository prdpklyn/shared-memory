# Benchmark Harness and Reporting Contract

This document defines the reporting and fixture contract for Workstream 4B and now documents the shipped `src/benchmark` runner surface.

The intent is to let the community:

- understand what the benchmark harness is expected to measure
- publish comparable reports across machines and providers
- review benchmark changes in pull requests against a stable JSON contract

## Scope

This slice is intentionally limited to:

- benchmark suite metadata
- benchmark report shape
- metric definitions
- community usage, publishing guidance, and the shipped CLI entrypoint

This slice does not define:

- dashboard integration
- any new MCP tool

## Shipped Runner Surface

The repo now ships an executable harness:

- command: `npm run benchmark`
- built entry: `/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/benchmark/main.js`

Supported options:

- `--suite <path>`: alternate suite metadata JSON
- `--case <id>`: limit execution to one or more case ids
- `--format markdown|json`: choose rendered output
- `--output <path>`: optionally persist the rendered output
- `--status sample|draft|final`: annotate report intent

Current hardening behavior:

- the runner uses an in-memory SQLite database
- each case executes in its own temp workspace
- the local deterministic LLM client is used by default
- `turnsToResolution` and `answerSpecificity` remain manual-review metrics in this runner version

## Quick Start

Build first:

```bash
npm run build
```

Run the full suite with Markdown output:

```bash
npm run benchmark -- --format markdown
```

Run the full suite with JSON output saved to disk:

```bash
npm run benchmark -- --format json --output benchmarks/reports/local-draft-report.json
```

Run a single case:

```bash
npm run benchmark -- --case cross-file-debug-01 --format markdown
```

Useful case ids from the shipped example suite:

- `bug-fix-01`
- `cross-file-debug-01`
- `architecture-01`
- `follow-up-01`
- `cold-start-01`

## How To Test The Harness Locally

Recommended local validation flow:

1. Run `npm run typecheck`.
2. Run `npm run build`.
3. Run `npm run benchmark -- --format json --output benchmarks/reports/local-draft-report.json`.
4. Inspect the saved report fields.
5. Run one or two focused cases with `--case` to sanity-check specific categories.

What success looks like:

- the command exits cleanly
- the output file is valid JSON
- `suite.suiteId` and `suite.suiteVersion` match the selected suite metadata
- every case has both `results.baseline` and `results.pipeline`
- every case has `assessment.winner`, `assessment.targetMet`, and `assessment.summary`
- pipeline runs usually include at least one `traceId`

Quick inspection command:

```bash
node -e "const report=require('./benchmarks/reports/local-draft-report.json'); console.log(report.cases.map(c => ({caseId:c.caseId,winner:c.assessment.winner,targetMet:c.assessment.targetMet,pipelineTraceIds:c.results.pipeline.traceIds.length})))"
```

Current expected limitations during testing:

- `turnsToResolution` and `answerSpecificity` are still manual-review metrics
- synthetic fixture workspaces are intentional, so results are for regression comparison rather than public leaderboard claims
- `follow_up` cases may note that the baseline path used a conservative manual resend proxy when raw retrieval had no usable session context

## Architecture Alignment

The benchmark contract stays aligned with the shipped architecture:

- `baseline` means the pre-pipeline or retrieval-oriented path without unified context packing.
- `pipeline` means the shipped unified context path centered on `memory.pack_context`, `memory.inspect`, and durable trace feedback.
- Report generation should depend on public runtime surfaces and generated outputs, not on private packer/scorer internals.
- `traceId` capture is optional for `baseline` and expected for `pipeline` when a pack was produced.

This keeps the benchmark layer a consumer of the architecture rather than a second implementation of it.

## Files in This Slice

- Doc: `/Users/thepradeeps/Documents/llm-token-memory-optimization/docs/benchmark-harness.md`
- Example suite metadata: `/Users/thepradeeps/Documents/llm-token-memory-optimization/benchmarks/fixtures/community-core-suite.example.json`
- Example report: `/Users/thepradeeps/Documents/llm-token-memory-optimization/benchmarks/reports/sample-report.json`

These JSON files are examples and format anchors. They are not benchmark claims.

## Benchmark Modes

Every report compares two modes:

- `baseline`: no unified multi-source context pack, no graph/convention/session candidate assembly requirement
- `pipeline`: unified context assembly with shipped source layering and trace surfaces

The harness should keep the following fixed across both modes:

- repository checkout
- task prompts
- fixture metadata
- provider configuration
- environment variables that affect routing or memory state

## Suite Metadata Contract

The suite metadata file should define enough information for any future runner to execute the same tasks consistently.

Required top-level fields:

| Field | Purpose |
|---|---|
| `schemaVersion` | Stable contract version for suite metadata |
| `suiteId` | Canonical suite identifier |
| `version` | Suite revision independent of harness code |
| `label` | Human-readable suite name |
| `status` | `example`, `draft`, or `stable` |
| `modes` | Expected comparison modes; currently `baseline` and `pipeline` |
| `categories` | Metric target definitions per benchmark category |
| `cases` | Individual benchmark case metadata |

Required per-category fields:

| Field | Purpose |
|---|---|
| `id` | Category identifier such as `bug_fix` or `cold_start` |
| `taskType` | Existing pipeline task type used for the case |
| `primaryMetric` | Metric that determines the target |
| `target.operator` | `lte` or `gte` |
| `target.value` | Numeric target |
| `target.unit` | `turns`, `ratio`, `score_5`, or `ms` |

Required per-case fields:

| Field | Purpose |
|---|---|
| `id` | Stable case identifier |
| `category` | Links the case to a target definition |
| `taskType` | Existing task type enum |
| `scope` | Scope object consistent with the shipped MCP/runtime contract |
| `title` | Human-readable case name |
| `prompt` | Prompt or prompt summary to reproduce the task |
| `expectedEvidence.files` | Canonical relevant files for precision/recall checks |
| `expectedEvidence.concepts` | Key concepts or decisions expected in a good answer |

## Report Contract

The report format is intentionally JSON-first so it can be generated by a harness and summarized into Markdown later.

Required top-level fields:

| Field | Purpose |
|---|---|
| `schemaVersion` | Stable report version |
| `reportId` | Unique report identifier |
| `status` | `sample`, `draft`, or `final` |
| `suite` | Suite identifier, version, and label |
| `generatedAt` | ISO timestamp |
| `runner` | Harness or manual runner metadata |
| `environment` | Machine, provider, and execution notes |
| `modes` | Mode metadata for `baseline` and `pipeline` |
| `cases` | Per-case comparison results |
| `aggregates` | Rollups across all completed cases |
| `manualReview` | Rubric version and reviewer notes for subjective metrics |

Required per-case result fields:

| Field | Purpose |
|---|---|
| `caseId` | Must match a suite case id |
| `taskType` | Copied from the suite for debugging |
| `category` | Copied from the suite for aggregation |
| `results.baseline.status` | `completed`, `failed`, or `skipped` |
| `results.pipeline.status` | `completed`, `failed`, or `skipped` |
| `results.*.metrics` | Partial metric map for the case |
| `results.*.notes` | Short execution notes |
| `results.*.traceIds` | Trace ids when available |
| `assessment.winner` | `baseline`, `pipeline`, `tie`, or `inconclusive` |
| `assessment.targetMet` | Whether the target was met by the winning or required mode |
| `assessment.summary` | Human-readable interpretation |

Supported metrics in this contract:

| Metric | Meaning |
|---|---|
| `turnsToResolution` | User-visible turns until first accepted resolution |
| `fileHitPrecision` | Relevant files surfaced divided by total files surfaced |
| `fileHitRecall` | Relevant files surfaced divided by expected relevant files |
| `answerSpecificity` | Manual score on a 1-5 rubric |
| `tokensSent` | Total prompt tokens sent during the case |
| `tokensSentRatioVsBaseline` | `pipeline.tokensSent / baseline.tokensSent` |
| `timeToFirstUsefulAnswerMs` | Wall-clock time until first materially useful answer |
| `retrievalLatencyMs` | Retrieval or pack latency attributable to context assembly |
| `wallClockMs` | End-to-end elapsed time for the case |

The first harness implementation does not need to emit every metric for every case. It should emit the primary metric for that case category and any cheap secondary diagnostics.

## Metric Definitions

### Turns to resolution

`turnsToResolution` is the number of assistant turns required before the task reaches the first acceptable answer or patch recommendation.

Rules:

- Count only task-solving turns, not setup chatter.
- If a run fails, omit the metric and mark the case `failed`.
- If the first harness is semi-manual, the operator must record the counting method in case notes.

### File-hit precision

Use:

`fileHitPrecision = matchedFiles / max(reportedFiles, 1)`

Where:

- `reportedFiles` is the set of unique files surfaced by the assistant output and, when available, the associated packed trace
- `matchedFiles` is `reportedFiles ∩ expectedEvidence.files`

Recommended companion metric:

`fileHitRecall = matchedFiles / expectedEvidence.files`

The Workstream 4B target gates on precision, not recall, but both are worth reporting.

### Answer specificity

Use a 1-5 rubric:

- `1`: generic answer with no concrete repo grounding
- `2`: mentions broad subsystems but no actionable repo evidence
- `3`: names specific modules/files or clear constraints
- `4`: names specific files/functions/decisions and gives a concrete next step
- `5`: precisely grounded answer with correct files, correct rationale, and low ambiguity

If the metric is manually scored, record reviewer and notes under `manualReview`.

### Tokens sent ratio vs baseline

Use:

`tokensSentRatioVsBaseline = pipeline.tokensSent / baseline.tokensSent`

Only compute this when both modes completed successfully.

### Time to first useful answer

This is the elapsed time from prompt start to the first answer that cites correct repo evidence or proposes a materially correct next step.

Use milliseconds in the JSON report even if the Markdown summary later renders seconds.

## Community Usage

Community contributors should treat this contract as the required output shape for both the shipped runner and any custom benchmark extensions.

Recommended workflow:

1. Select or fork a suite metadata file from `benchmarks/fixtures/`.
2. Run `npm run benchmark -- --format json --output <path>` against the same repo state and configuration you want to evaluate.
3. Optionally render a Markdown summary with `npm run benchmark -- --format markdown`.
4. Attach the JSON report and a short Markdown summary in the PR description or issue.
5. Call out any manual scoring, skipped cases, or provider-specific deviations.

If you are preparing a community-facing benchmark artifact, prefer this sequence:

```bash
npm run typecheck
npm run build
npm run test:contract
npm run benchmark -- --status draft --format json --output benchmarks/reports/community-draft.json
npm run benchmark -- --status draft --format markdown
```

## Report Publishing Rules

Every published benchmark report should state:

- whether it is `sample`, `draft`, or `final`
- the exact suite id and suite version
- repository commit or tag
- provider configuration used for the run
- whether scores came from a prototype runner, manual run, or final harness

Do not present example artifacts in this repo as measured project claims.

Before publishing a non-sample report, confirm:

- the repo commit or tag is recorded
- the suite id/version are included
- the provider/runtime mode is described honestly
- any manual scoring is called out explicitly
- the report is generated from the real harness, not hand-edited JSON

## Assumptions the Harness Must Satisfy

The harness implementation can vary, but it should satisfy these assumptions so it remains compatible with this doc slice:

- It can load suite metadata without requiring `src/benchmark`-specific hidden fields.
- It can emit the JSON report shape documented here.
- It can preserve optional `traceIds` from `memory.pack_context` for pipeline runs.
- It can mark cases `failed` or `skipped` without producing fake metric values.
- It can keep baseline and pipeline runs isolated enough to avoid stale state contamination, ideally with per-run DB snapshots or reset hooks.

## Recommended Main-Branch Integration Notes

- Keep report generation outside dashboard code and outside MCP until the harness surface is stable.
- Prefer a future `benchmarks/` root for suite data, reports, and exported summaries; keep execution code in `src/benchmark` when that lands.
- Add a Markdown exporter later, but treat the JSON report as the source of truth.
- Reuse existing task types, scope objects, `traceId` semantics, and public runtime tools instead of inventing benchmark-only equivalents.
