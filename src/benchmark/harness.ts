import type { MemoryChunk, RetrievalResult } from '../core/types.js';
import type { OrderedPack } from '../pipeline/types.js';

import {
  AUTOMATED_BENCHMARK_METRICS,
  BENCHMARK_PRIMARY_METRICS,
  MANUAL_BENCHMARK_METRICS,
  type BenchmarkMetricStatus,
  type BenchmarkMode,
  type BenchmarkPrimaryMetric,
  type BenchmarkRunMetrics,
  type BenchmarkRunResult,
  type BenchmarkRuntimeSubject,
  type BenchmarkScenario,
  type BenchmarkScenarioComparison,
  type BenchmarkSuiteResult,
  type BenchmarkSuiteSummary,
  type MaybePromise
} from './types.js';

export type BenchmarkHarnessOptions<TRuntime extends BenchmarkRuntimeSubject> = {
  createRuntime: () => MaybePromise<TRuntime>;
  closeRuntime?: (runtime: TRuntime) => MaybePromise<void>;
};

function normalizeFiles(files: string[] | undefined): string[] {
  return [...new Set((files ?? [])
    .map((file) => file.trim())
    .filter((file) => file.length > 0))]
    .sort((left, right) => left.localeCompare(right));
}

function validateScenarioDefinitions<TRuntime extends BenchmarkRuntimeSubject>(
  scenarios: ReadonlyArray<BenchmarkScenario<TRuntime>>
): void {
  const seen = new Set<string>();

  for (const scenario of scenarios) {
    if (scenario.id.trim().length === 0) {
      throw new Error('Benchmark scenarios require a non-empty id.');
    }

    if (seen.has(scenario.id)) {
      throw new Error(`Duplicate benchmark scenario id: ${scenario.id}`);
    }
    seen.add(scenario.id);

    if (scenario.name.trim().length === 0) {
      throw new Error(`Benchmark scenario ${scenario.id} requires a non-empty name.`);
    }

    if (scenario.query.trim().length === 0) {
      throw new Error(`Benchmark scenario ${scenario.id} requires a non-empty query.`);
    }

    if (scenario.tokenBudget !== undefined && (!Number.isFinite(scenario.tokenBudget) || scenario.tokenBudget <= 0)) {
      throw new Error(`Benchmark scenario ${scenario.id} requires a positive tokenBudget when provided.`);
    }
  }
}

function extractChunkFiles(chunks: readonly MemoryChunk[]): string[] {
  const files = chunks.flatMap((chunk) => {
    const fromList = Array.isArray(chunk.metadata.sourceFiles)
      ? chunk.metadata.sourceFiles.filter((value): value is string => typeof value === 'string')
      : [];
    const fromSource = typeof chunk.metadata.source === 'string' ? [chunk.metadata.source] : [];
    return [...fromList, ...fromSource];
  });

  return normalizeFiles(files);
}

function extractPackFiles(pack: OrderedPack): string[] {
  const files = pack.items.flatMap((item) => {
    const fromList = Array.isArray(item.candidate.provenance.sourceFiles)
      ? item.candidate.provenance.sourceFiles.filter((value): value is string => typeof value === 'string')
      : [];
    const fromSource = item.candidate.provenance.sourceFile === undefined
      ? []
      : [item.candidate.provenance.sourceFile];
    return [...fromList, ...fromSource];
  });

  return normalizeFiles(files);
}

function intersectFiles(expectedFiles: readonly string[], returnedFiles: readonly string[]): string[] {
  const returned = new Set(returnedFiles);
  return normalizeFiles(expectedFiles.filter((file) => returned.has(file)));
}

function computePrecision(matchedFiles: readonly string[], returnedFiles: readonly string[]): number | null {
  if (returnedFiles.length === 0) {
    return null;
  }

  return matchedFiles.length / returnedFiles.length;
}

function computeRecall(matchedFiles: readonly string[], expectedFiles: readonly string[]): number | null {
  if (expectedFiles.length === 0) {
    return null;
  }

  return matchedFiles.length / expectedFiles.length;
}

function buildRunMetrics(args: {
  tokensSent: number;
  retrievalLatencyMs: number;
  expectedFiles: string[];
  returnedFiles: string[];
  matchedFiles: string[];
}): BenchmarkRunMetrics {
  return {
    tokensSent: Math.max(0, Math.floor(args.tokensSent)),
    retrievalLatencyMs: Math.max(0, Math.floor(args.retrievalLatencyMs)),
    timeToFirstUsefulAnswerMs: Math.max(0, Math.floor(args.retrievalLatencyMs)),
    fileHitPrecision: computePrecision(args.matchedFiles, args.returnedFiles),
    fileHitRecall: computeRecall(args.matchedFiles, args.expectedFiles),
    matchedFileCount: args.matchedFiles.length,
    returnedFileCount: args.returnedFiles.length,
    turnsToResolution: null,
    answerSpecificity: null
  };
}

function buildBaselineResult(
  result: RetrievalResult,
  expectedFiles: string[]
): BenchmarkRunResult {
  const returnedFiles = extractChunkFiles([...result.tierOne, ...result.tierTwo]);
  const matchedFiles = intersectFiles(expectedFiles, returnedFiles);

  return {
    mode: 'baseline',
    expectedFiles,
    returnedFiles,
    matchedFiles,
    itemCount: result.tierOne.length + result.tierTwo.length + (result.tierZero === null ? 0 : 1),
    metrics: buildRunMetrics({
      tokensSent: result.totalTokenEstimate,
      retrievalLatencyMs: result.retrievalLatencyMs,
      expectedFiles,
      returnedFiles,
      matchedFiles
    })
  };
}

function buildPipelineResult(
  pack: OrderedPack,
  expectedFiles: string[]
): BenchmarkRunResult {
  const returnedFiles = extractPackFiles(pack);
  const matchedFiles = intersectFiles(expectedFiles, returnedFiles);

  return {
    mode: 'pipeline',
    expectedFiles,
    returnedFiles,
    matchedFiles,
    itemCount: pack.items.length,
    traceId: pack.traceId,
    metrics: buildRunMetrics({
      tokensSent: pack.metadata.totalTokens,
      retrievalLatencyMs: pack.metadata.retrievalLatencyMs,
      expectedFiles,
      returnedFiles,
      matchedFiles
    })
  };
}

function getPrimaryMetricStatus(metric: BenchmarkPrimaryMetric): BenchmarkMetricStatus {
  return MANUAL_BENCHMARK_METRICS.includes(metric as (typeof MANUAL_BENCHMARK_METRICS)[number])
    ? 'pending_manual'
    : 'measured';
}

function getPrimaryMetricValue(
  metric: BenchmarkPrimaryMetric,
  run: BenchmarkRunResult
): number | null {
  switch (metric) {
    case 'tokens_sent':
      return run.metrics.tokensSent;
    case 'retrieval_latency_ms':
      return run.metrics.retrievalLatencyMs;
    case 'file_hit_precision':
      return run.metrics.fileHitPrecision;
    case 'file_hit_recall':
      return run.metrics.fileHitRecall;
    case 'time_to_first_useful_answer_ms':
      return run.metrics.timeToFirstUsefulAnswerMs;
    case 'turns_to_resolution':
      return run.metrics.turnsToResolution;
    case 'answer_specificity':
      return run.metrics.answerSpecificity;
  }
}

function average(values: Array<number | null>): number | null {
  const filtered = values.filter((value): value is number => value !== null && Number.isFinite(value));
  if (filtered.length === 0) {
    return null;
  }

  return filtered.reduce((sum, value) => sum + value, 0) / filtered.length;
}

function summarizeComparisons(comparisons: BenchmarkScenarioComparison[]): BenchmarkSuiteSummary {
  return {
    scenarioCount: comparisons.length,
    kindsCovered: [...new Set(comparisons.map((comparison) => comparison.scenario.kind))].sort(),
    automatedMetrics: [...AUTOMATED_BENCHMARK_METRICS],
    manualMetricsPending: [...MANUAL_BENCHMARK_METRICS],
    averageTokenSavingsRatio: average(
      comparisons.map((comparison) => {
        const baselineTokens = comparison.baseline.metrics.tokensSent;
        if (baselineTokens <= 0) {
          return null;
        }

        return 1 - (comparison.pipeline.metrics.tokensSent / baselineTokens);
      })
    ),
    averageLatencyDeltaMs: average(
      comparisons.map((comparison) => comparison.pipeline.metrics.retrievalLatencyMs - comparison.baseline.metrics.retrievalLatencyMs)
    ),
    averagePrecisionDelta: average(
      comparisons.map((comparison) => {
        const baseline = comparison.baseline.metrics.fileHitPrecision;
        const pipeline = comparison.pipeline.metrics.fileHitPrecision;
        if (baseline === null || pipeline === null) {
          return null;
        }

        return pipeline - baseline;
      })
    ),
    averageRecallDelta: average(
      comparisons.map((comparison) => {
        const baseline = comparison.baseline.metrics.fileHitRecall;
        const pipeline = comparison.pipeline.metrics.fileHitRecall;
        if (baseline === null || pipeline === null) {
          return null;
        }

        return pipeline - baseline;
      })
    ),
    coldStartLatencyDeltaMs: average(
      comparisons
        .filter((comparison) => comparison.scenario.kind === 'cold_start')
        .map((comparison) => comparison.pipeline.metrics.timeToFirstUsefulAnswerMs - comparison.baseline.metrics.timeToFirstUsefulAnswerMs)
    )
  };
}

export class RetrievalBenchmarkHarness<TRuntime extends BenchmarkRuntimeSubject> {
  private readonly createRuntime: () => MaybePromise<TRuntime>;
  private readonly closeRuntime?: (runtime: TRuntime) => MaybePromise<void>;

  public constructor(options: BenchmarkHarnessOptions<TRuntime>) {
    this.createRuntime = options.createRuntime;
    this.closeRuntime = options.closeRuntime;
  }

  public async compareScenario(
    scenario: BenchmarkScenario<TRuntime>
  ): Promise<BenchmarkScenarioComparison> {
    validateScenarioDefinitions([scenario]);
    const baseline = await this.runScenario('baseline', scenario);
    const pipeline = await this.runScenario('pipeline', scenario);
    const primaryMetric = BENCHMARK_PRIMARY_METRICS[scenario.kind];

    return {
      scenario: {
        id: scenario.id,
        kind: scenario.kind,
        name: scenario.name,
        query: scenario.query,
        taskType: scenario.taskType,
        primaryMetric: {
          name: primaryMetric,
          status: getPrimaryMetricStatus(primaryMetric),
          baseline: getPrimaryMetricValue(primaryMetric, baseline),
          pipeline: getPrimaryMetricValue(primaryMetric, pipeline)
        }
      },
      baseline,
      pipeline,
      deltas: {
        tokensSent: pipeline.metrics.tokensSent - baseline.metrics.tokensSent,
        retrievalLatencyMs: pipeline.metrics.retrievalLatencyMs - baseline.metrics.retrievalLatencyMs,
        timeToFirstUsefulAnswerMs: pipeline.metrics.timeToFirstUsefulAnswerMs - baseline.metrics.timeToFirstUsefulAnswerMs,
        fileHitPrecision: baseline.metrics.fileHitPrecision === null || pipeline.metrics.fileHitPrecision === null
          ? null
          : pipeline.metrics.fileHitPrecision - baseline.metrics.fileHitPrecision,
        fileHitRecall: baseline.metrics.fileHitRecall === null || pipeline.metrics.fileHitRecall === null
          ? null
          : pipeline.metrics.fileHitRecall - baseline.metrics.fileHitRecall
      }
    };
  }

  public async compareScenarios(
    scenarios: ReadonlyArray<BenchmarkScenario<TRuntime>>
  ): Promise<BenchmarkSuiteResult> {
    validateScenarioDefinitions(scenarios);
    const results: BenchmarkScenarioComparison[] = [];
    for (const scenario of scenarios) {
      results.push(await this.compareScenario(scenario));
    }

    return {
      scenarios: results,
      summary: summarizeComparisons(results)
    };
  }

  private async runScenario(
    mode: BenchmarkMode,
    scenario: BenchmarkScenario<TRuntime>
  ): Promise<BenchmarkRunResult> {
    return this.withRuntime(async (runtime) => {
      await scenario.setup?.(runtime);
      const expectedFiles = normalizeFiles(scenario.expectedFiles);

      if (mode === 'baseline') {
        const result = await runtime.retrieve(scenario.query, scenario.scope);
        return buildBaselineResult(result, expectedFiles);
      }

      const pack = await runtime.packContext({
        query: scenario.query,
        tokenBudget: scenario.tokenBudget,
        taskType: scenario.taskType,
        scope: scenario.scope
      });
      return buildPipelineResult(pack, expectedFiles);
    });
  }

  private async withRuntime<TResult>(callback: (runtime: TRuntime) => Promise<TResult>): Promise<TResult> {
    const runtime = await Promise.resolve(this.createRuntime());
    try {
      return await callback(runtime);
    } finally {
      if (this.closeRuntime !== undefined) {
        await this.closeRuntime(runtime);
      } else if (typeof runtime.close === 'function') {
        runtime.close();
      }
    }
  }
}

export const __internal = Object.freeze({
  normalizeFiles,
  extractChunkFiles,
  extractPackFiles,
  intersectFiles,
  computePrecision,
  computeRecall,
  buildRunMetrics,
  buildBaselineResult,
  buildPipelineResult,
  summarizeComparisons,
  validateScenarioDefinitions,
  getPrimaryMetricStatus,
  getPrimaryMetricValue
});
