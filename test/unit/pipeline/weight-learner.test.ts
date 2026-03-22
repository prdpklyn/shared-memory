import { afterEach, describe, expect, it } from 'vitest';

import { AdaptiveScorer } from '../../../src/pipeline/scorer.js';
import { InMemoryTraceLogger } from '../../../src/pipeline/trace-logger.js';
import { __internal, TraceWeightLearner } from '../../../src/pipeline/weight-learner.js';
import type { TraceEntry } from '../../../src/pipeline/types.js';

function createTrace(
  traceId: string,
  score: number,
  signals: TraceEntry['packedItems'][number]['signals'],
  timestamp: string
): TraceEntry {
  return {
    traceId,
    sessionId: 'session-1',
    projectId: 'repo-a',
    timestamp,
    query: 'scope follow-up',
    taskType: 'follow_up',
    packedItems: [{
      id: `${traceId}-item`,
      sourceType: 'session',
      score,
      signals,
      sourceFiles: []
    }],
    packedFiles: [],
    totalTokens: 120,
    retrievalLatencyMs: 20
  };
}

describe('TraceWeightLearner', () => {
  const loggers: InMemoryTraceLogger[] = [];

  afterEach(() => {
    for (const logger of loggers) {
      logger.close();
    }
    loggers.length = 0;
  });

  it('shifts task weights toward successful signal profiles and away from misses', () => {
    const logger = new InMemoryTraceLogger();
    loggers.push(logger);

    logger.logRetrieval(createTrace(
      'trace-1',
      0.95,
      {
        semanticSimilarity: 0.2,
        decayScore: 0.1,
        sessionRecency: 1,
        graphRank: 0.1,
        decisionValue: 0.8
      },
      '2026-03-22T00:00:00.000Z'
    ));
    logger.logFeedback({
      traceId: 'trace-1',
      outcome: 'success',
      turnsToComplete: 1,
      qualitySignal: 1
    });

    logger.logRetrieval(createTrace(
      'trace-2',
      0.9,
      {
        semanticSimilarity: 0.15,
        decayScore: 0.1,
        sessionRecency: 0.95,
        graphRank: 0.1,
        decisionValue: 0.75
      },
      '2026-03-22T00:00:10.000Z'
    ));
    logger.logFeedback({
      traceId: 'trace-2',
      outcome: 'success',
      turnsToComplete: 2,
      qualitySignal: 0.9
    });

    logger.logRetrieval(createTrace(
      'trace-3',
      0.8,
      {
        semanticSimilarity: 1,
        decayScore: 0.7,
        sessionRecency: 0.05,
        graphRank: 0.05,
        decisionValue: 0.1
      },
      '2026-03-22T00:00:20.000Z'
    ));
    logger.logFeedback({
      traceId: 'trace-3',
      outcome: 'miss',
      missedFiles: ['src/session.ts'],
      qualitySignal: 0.8
    });

    const scorer = new AdaptiveScorer();
    const learner = new TraceWeightLearner(logger, {
      minExamples: 3,
      alpha: 0.1
    });

    const current = scorer.getAllWeights();
    const updated = learner.computeProfiles(current);

    expect(updated.follow_up).toBeDefined();
    expect((updated.follow_up?.semanticSimilarity ?? 1)).toBeLessThan(current.follow_up.semanticSimilarity);
    expect((updated.follow_up?.decisionValue ?? 0)).toBeGreaterThan(current.follow_up.decisionValue);
  });

  it('does not update profiles when there is not enough feedback yet', () => {
    const logger = new InMemoryTraceLogger();
    loggers.push(logger);

    logger.logRetrieval(createTrace(
      'trace-1',
      0.9,
      {
        semanticSimilarity: 0.6,
        decayScore: 0.2,
        sessionRecency: 0.4,
        graphRank: 0.2,
        decisionValue: 0.3
      },
      '2026-03-22T00:00:00.000Z'
    ));
    logger.logFeedback({
      traceId: 'trace-1',
      outcome: 'success'
    });

    const learner = new TraceWeightLearner(logger, { minExamples: 2 });
    const updates = learner.computeProfiles(new AdaptiveScorer().getAllWeights());

    expect(updates.follow_up).toBeUndefined();
  });

  it('covers helper branches for empty signal profiles and default-quality helpers', () => {
    expect(__internal.averageSignalProfile([{
      id: 'no-signals',
      sourceType: 'memory',
      score: 0.5
    }])).toBeNull();

    expect(__internal.defaultQuality('success')).toBe(1);
    expect(__internal.defaultQuality('partial')).toBe(0.65);
    expect(__internal.defaultQuality('miss')).toBe(0.85);

    const normalized = __internal.normalizeWeights({
      semanticSimilarity: Number.NaN,
      decayScore: 0,
      sessionRecency: 0,
      graphRank: 0,
      decisionValue: 0
    }, 0);
    expect(normalized.semanticSimilarity).toBeCloseTo(0.2, 10);

    const clamped = __internal.clampShift({
      semanticSimilarity: 0.4,
      decayScore: 0.2,
      sessionRecency: 0.2,
      graphRank: 0.1,
      decisionValue: 0.1
    }, {
      semanticSimilarity: 1,
      decayScore: 1,
      sessionRecency: 0,
      graphRank: 0,
      decisionValue: 0
    }, 0.08);
    expect(clamped.semanticSimilarity).toBeLessThan(0.481);

    const weights = {
      semanticSimilarity: 0.1,
      decayScore: 0.1,
      sessionRecency: 0.1,
      graphRank: 0.1,
      decisionValue: 0.1
    };
    __internal.applyMissedFileHint(weights, 0);
    expect(weights.graphRank).toBeCloseTo(0.1, 10);
    __internal.applyMissedFileHint(weights, 3);
    expect(weights.graphRank).toBeGreaterThan(0.1);
  });
});
