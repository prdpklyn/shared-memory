import { describe, expect, it } from 'vitest';

import { RetrievalBenchmarkHarness, __internal } from '../../../src/benchmark/harness.js';
import type { BenchmarkRuntimeSubject, BenchmarkScenario } from '../../../src/benchmark/types.js';
import type { MemoryChunk, RetrievalResult } from '../../../src/core/types.js';
import type { OrderedPack } from '../../../src/pipeline/types.js';

function createChunk(id: string, source: string): MemoryChunk {
  return {
    id,
    memoryType: 'knowledge',
    tier: 1,
    pinned: false,
    scope: { level: 'global' },
    topic: id,
    cluster: 'REFERENCE',
    content: `content-${id}`,
    rawCharCount: 20,
    compressedContent: null,
    compressedCharCount: null,
    compressionStatus: 'complete',
    compressionRetries: 0,
    compressionError: null,
    compressedAt: null,
    embeddingStatus: 'complete',
    accessCount: 0,
    decayScore: 0.5,
    related: [],
    sourceIngester: 'test',
    metadata: {
      source
    },
    createdAt: '2026-03-22T00:00:00.000Z',
    updatedAt: '2026-03-22T00:00:00.000Z',
    lastAccessedAt: null
  };
}

function createBaselineResult(): RetrievalResult {
  return {
    tierZero: null,
    tierOne: [
      createChunk('memory-a', 'src/auth.ts')
    ],
    tierTwo: [
      createChunk('memory-b', 'docs/notes.md')
    ],
    totalTokenEstimate: 500,
    retrievalLatencyMs: 14
  };
}

function createPipelinePack(): OrderedPack {
  return {
    items: [
      {
        candidate: {
          id: 'graph-a',
          sourceType: 'graph',
          content: 'auth graph content',
          tokenCount: 90,
          embedding: null,
          scope: { level: 'project', projectId: 'repo-a' },
          signals: {
            semanticSimilarity: 0.9,
            decayScore: 0.1,
            sessionRecency: 0,
            graphRank: 0.8,
            decisionValue: 0.7
          },
          provenance: {
            sourceFile: 'src/auth.ts',
            sourceFiles: ['src/session.ts'],
            ingestionTime: '2026-03-22T00:00:00.000Z'
          }
        },
        score: 0.88,
        utilityPerToken: 0.009
      }
    ],
    metadata: {
      totalTokens: 220,
      tokenBudget: 300,
      sourceBreakdown: {
        graph: { count: 1, tokens: 220 }
      },
      topScore: 0.88,
      meanScore: 0.88,
      diversityScore: 1,
      scopeUsed: { level: 'project', projectId: 'repo-a' },
      taskTypeUsed: 'bug_fix',
      retrievalLatencyMs: 18
    },
    traceId: 'trace-1',
    footer: 'footer',
    contextText: 'context'
  };
}

class StubRuntime implements BenchmarkRuntimeSubject {
  public closed = false;
  public setupCount = 0;

  public async retrieve(): Promise<RetrievalResult> {
    return createBaselineResult();
  }

  public async packContext(): Promise<OrderedPack> {
    return createPipelinePack();
  }

  public close(): void {
    this.closed = true;
  }
}

describe('RetrievalBenchmarkHarness', () => {
  it('compares baseline retrieval against pipeline retrieval with planned metrics', async () => {
    const runtimes: StubRuntime[] = [];
    const harness = new RetrievalBenchmarkHarness<StubRuntime>({
      createRuntime: () => {
        const runtime = new StubRuntime();
        runtimes.push(runtime);
        return runtime;
      }
    });

    const scenario: BenchmarkScenario<StubRuntime> = {
      id: 'cross-file',
      kind: 'cross_file_debug',
      name: 'Cross-file debug',
      query: 'trace auth session flow',
      taskType: 'bug_fix',
      scope: { level: 'project', projectId: 'repo-a' },
      expectedFiles: ['src/auth.ts', 'src/session.ts'],
      setup: async (runtime) => {
        runtime.setupCount += 1;
      }
    };

    const comparison = await harness.compareScenario(scenario);

    expect(runtimes).toHaveLength(2);
    expect(runtimes.every((runtime) => runtime.closed)).toBe(true);
    expect(runtimes.every((runtime) => runtime.setupCount === 1)).toBe(true);

    expect(comparison.scenario.primaryMetric.name).toBe('file_hit_precision');
    expect(comparison.scenario.primaryMetric.status).toBe('measured');
    expect(comparison.scenario.primaryMetric.baseline).toBe(0.5);
    expect(comparison.scenario.primaryMetric.pipeline).toBe(1);

    expect(comparison.baseline.returnedFiles).toEqual(['docs/notes.md', 'src/auth.ts']);
    expect(comparison.pipeline.returnedFiles).toEqual(['src/auth.ts', 'src/session.ts']);
    expect(comparison.baseline.metrics.fileHitRecall).toBe(0.5);
    expect(comparison.pipeline.metrics.fileHitRecall).toBe(1);
    expect(comparison.pipeline.traceId).toBe('trace-1');
    expect(comparison.deltas.tokensSent).toBe(-280);
    expect(comparison.deltas.fileHitPrecision).toBe(0.5);
  });

  it('summarizes mixed scenario suites and flags manual-only primary metrics', async () => {
    const harness = new RetrievalBenchmarkHarness<StubRuntime>({
      createRuntime: () => new StubRuntime()
    });

    const results = await harness.compareScenarios([
      {
        id: 'bug-fix',
        kind: 'bug_fix',
        name: 'Bug fix',
        query: 'fix auth',
        taskType: 'bug_fix'
      },
      {
        id: 'cold-start',
        kind: 'cold_start',
        name: 'Cold start',
        query: 'auth checks',
        taskType: 'general'
      }
    ]);

    expect(results.summary.scenarioCount).toBe(2);
    expect(results.summary.kindsCovered).toEqual(['bug_fix', 'cold_start']);
    expect(results.summary.averageTokenSavingsRatio).toBe(0.56);
    expect(results.summary.averageLatencyDeltaMs).toBe(4);
    expect(results.summary.coldStartLatencyDeltaMs).toBe(4);
    expect(results.scenarios[0]?.scenario.primaryMetric.status).toBe('pending_manual');
    expect(results.scenarios[0]?.scenario.primaryMetric.pipeline).toBeNull();
  });
});

describe('benchmark harness internals', () => {
  it('normalizes files and computes precision/recall defensively', () => {
    expect(__internal.normalizeFiles([' src/auth.ts ', 'src/auth.ts', '', 'src/session.ts'])).toEqual([
      'src/auth.ts',
      'src/session.ts'
    ]);
    expect(__internal.computePrecision(['src/auth.ts'], ['src/auth.ts', 'src/session.ts'])).toBe(0.5);
    expect(__internal.computePrecision([], [])).toBeNull();
    expect(__internal.computeRecall(['src/auth.ts'], ['src/auth.ts', 'src/session.ts'])).toBe(0.5);
    expect(__internal.computeRecall([], [])).toBeNull();
  });

  it('validates scenario definitions before execution', () => {
    expect(() =>
      __internal.validateScenarioDefinitions([
        {
          id: 'duplicate',
          kind: 'bug_fix',
          name: 'One',
          query: 'first query',
          taskType: 'bug_fix'
        },
        {
          id: 'duplicate',
          kind: 'cold_start',
          name: 'Two',
          query: 'second query',
          taskType: 'general'
        }
      ])
    ).toThrow(/Duplicate benchmark scenario id/);

    expect(() =>
      __internal.validateScenarioDefinitions([
        {
          id: 'blank-query',
          kind: 'bug_fix',
          name: 'Blank Query',
          query: '   ',
          taskType: 'bug_fix'
        }
      ])
    ).toThrow(/non-empty query/);
  });
});
