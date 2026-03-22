import type { MemoryScope, RetrievalResult } from '../core/types.js';
import type { OrderedPack, TaskType } from '../pipeline/types.js';

export const BENCHMARK_SCENARIO_KINDS = [
  'bug_fix',
  'cross_file_debug',
  'architecture_question',
  'follow_up_task',
  'cold_start'
] as const;
export type BenchmarkScenarioKind = (typeof BENCHMARK_SCENARIO_KINDS)[number];

export const BENCHMARK_PRIMARY_METRICS = Object.freeze({
  bug_fix: 'turns_to_resolution',
  cross_file_debug: 'file_hit_precision',
  architecture_question: 'answer_specificity',
  follow_up_task: 'tokens_sent',
  cold_start: 'time_to_first_useful_answer_ms'
} satisfies Record<BenchmarkScenarioKind, BenchmarkPrimaryMetric>);

export const AUTOMATED_BENCHMARK_METRICS = [
  'tokens_sent',
  'retrieval_latency_ms',
  'file_hit_precision',
  'file_hit_recall',
  'time_to_first_useful_answer_ms'
] as const;
export type AutomatedBenchmarkMetric = (typeof AUTOMATED_BENCHMARK_METRICS)[number];

export const MANUAL_BENCHMARK_METRICS = [
  'turns_to_resolution',
  'answer_specificity'
] as const;
export type ManualBenchmarkMetric = (typeof MANUAL_BENCHMARK_METRICS)[number];

export type BenchmarkPrimaryMetric = AutomatedBenchmarkMetric | ManualBenchmarkMetric;
export type BenchmarkMetricStatus = 'measured' | 'pending_manual';
export type BenchmarkMode = 'baseline' | 'pipeline';
export type MaybePromise<T> = T | Promise<T>;

export type BenchmarkRuntimeSubject = {
  retrieve(query: string, scope?: MemoryScope): Promise<RetrievalResult>;
  packContext(args: {
    query: string;
    tokenBudget?: number;
    taskType?: TaskType;
    scope?: MemoryScope;
  }): Promise<OrderedPack>;
  close?: () => void;
};

export type BenchmarkScenario<TRuntime extends BenchmarkRuntimeSubject = BenchmarkRuntimeSubject> = {
  id: string;
  kind: BenchmarkScenarioKind;
  name: string;
  query: string;
  taskType: TaskType;
  scope?: MemoryScope;
  tokenBudget?: number;
  expectedFiles?: string[];
  setup?: (runtime: TRuntime) => MaybePromise<void>;
};

export type BenchmarkRunMetrics = {
  tokensSent: number;
  retrievalLatencyMs: number;
  timeToFirstUsefulAnswerMs: number;
  fileHitPrecision: number | null;
  fileHitRecall: number | null;
  matchedFileCount: number;
  returnedFileCount: number;
  turnsToResolution: number | null;
  answerSpecificity: number | null;
};

export type BenchmarkRunResult = {
  mode: BenchmarkMode;
  expectedFiles: string[];
  returnedFiles: string[];
  matchedFiles: string[];
  itemCount: number;
  traceId?: string;
  metrics: BenchmarkRunMetrics;
};

export type BenchmarkPrimaryMetricSummary = {
  name: BenchmarkPrimaryMetric;
  status: BenchmarkMetricStatus;
  baseline: number | null;
  pipeline: number | null;
};

export type BenchmarkScenarioComparison = {
  scenario: {
    id: string;
    kind: BenchmarkScenarioKind;
    name: string;
    query: string;
    taskType: TaskType;
    primaryMetric: BenchmarkPrimaryMetricSummary;
  };
  baseline: BenchmarkRunResult;
  pipeline: BenchmarkRunResult;
  deltas: {
    tokensSent: number;
    retrievalLatencyMs: number;
    timeToFirstUsefulAnswerMs: number;
    fileHitPrecision: number | null;
    fileHitRecall: number | null;
  };
};

export type BenchmarkSuiteSummary = {
  scenarioCount: number;
  kindsCovered: BenchmarkScenarioKind[];
  automatedMetrics: AutomatedBenchmarkMetric[];
  manualMetricsPending: ManualBenchmarkMetric[];
  averageTokenSavingsRatio: number | null;
  averageLatencyDeltaMs: number | null;
  averagePrecisionDelta: number | null;
  averageRecallDelta: number | null;
  coldStartLatencyDeltaMs: number | null;
};

export type BenchmarkSuiteResult = {
  scenarios: BenchmarkScenarioComparison[];
  summary: BenchmarkSuiteSummary;
};
