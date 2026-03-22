import { afterEach, describe, expect, it } from 'vitest';

import { __internal, InMemoryTraceLogger } from '../../../src/pipeline/trace-logger.js';
import type { TraceEntry } from '../../../src/pipeline/types.js';

function createTraceEntry(traceId: string, timestamp: string): TraceEntry {
  return {
    traceId,
    sessionId: 'session-1',
    projectId: 'repo-a',
    timestamp,
    query: 'auth flow',
    taskType: 'follow_up',
    packedItems: [{
      id: `${traceId}-item`,
      sourceType: 'graph',
      score: 0.9,
      signals: {
        semanticSimilarity: 0.7,
        decayScore: 0.1,
        sessionRecency: 0.2,
        graphRank: 1,
        decisionValue: 0.3
      },
      sourceFiles: ['src/auth.ts']
    }],
    packedFiles: ['src/auth.ts'],
    totalTokens: 180,
    retrievalLatencyMs: 35
  };
}

describe('SqliteTraceLogger', () => {
  const loggers: InMemoryTraceLogger[] = [];

  afterEach(() => {
    for (const logger of loggers) {
      logger.close();
    }
    loggers.length = 0;
  });

  it('persists retrieval traces and feedback with recent/session lookups', () => {
    const logger = new InMemoryTraceLogger();
    loggers.push(logger);

    logger.logRetrieval(createTraceEntry('trace-1', '2026-03-22T00:00:00.000Z'));
    logger.logRetrieval(createTraceEntry('trace-2', '2026-03-22T00:00:10.000Z'));

    const feedback = logger.logFeedback({
      traceId: 'trace-2',
      outcome: 'success',
      turnsToComplete: 2,
      qualitySignal: 0.9
    });

    expect(feedback.source).toBe('explicit');
    expect(logger.countTraces()).toBe(2);
    expect(logger.countFeedback()).toBe(1);
    expect(logger.getLast()?.traceId).toBe('trace-2');
    expect(logger.getLastForSession('session-1')?.traceId).toBe('trace-2');
    expect(logger.getById('trace-2')?.feedback?.outcome).toBe('success');
    expect(logger.getById('trace-2')?.packedFiles).toContain('src/auth.ts');
    expect(logger.getRecent(2)).toHaveLength(2);
  });

  it('upserts feedback per trace and exposes examples for learning', () => {
    const logger = new InMemoryTraceLogger();
    loggers.push(logger);

    logger.logRetrieval(createTraceEntry('trace-1', '2026-03-22T00:00:00.000Z'));
    logger.logFeedback({
      traceId: 'trace-1',
      outcome: 'miss',
      missedFiles: ['src/missing.ts'],
      source: 'implicit'
    });
    logger.logFeedback({
      traceId: 'trace-1',
      outcome: 'partial',
      turnsToComplete: 4,
      qualitySignal: 0.6
    });

    expect(logger.countFeedback()).toBe(1);
    expect(logger.getById('trace-1')?.feedback?.outcome).toBe('partial');
    expect(logger.getById('trace-1')?.feedback?.source).toBe('explicit');
    expect(logger.listFeedbackExamples('follow_up')).toHaveLength(1);
  });

  it('normalizes helper inputs and rejects feedback for unknown traces', () => {
    const logger = new InMemoryTraceLogger();
    loggers.push(logger);

    expect(__internal.parseJson(null, ['fallback'])).toEqual(['fallback']);
    expect(__internal.parseJson('not-json', ['fallback'])).toEqual(['fallback']);
    expect(__internal.normalizeTurnsToComplete(Number.NaN)).toBeUndefined();
    expect(__internal.normalizeTurnsToComplete(-3)).toBe(0);
    expect(__internal.normalizeQualitySignal(Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(__internal.normalizeQualitySignal(2)).toBe(1);
    expect(logger.getById('missing')).toBeNull();

    expect(() =>
      logger.logFeedback({
        traceId: 'missing',
        outcome: 'miss'
      })
    ).toThrow(/Unknown traceId/);
  });

  it('lists feedback examples with and without a task-type filter', () => {
    const logger = new InMemoryTraceLogger();
    loggers.push(logger);

    logger.logRetrieval(createTraceEntry('trace-1', '2026-03-22T00:00:00.000Z'));
    logger.logFeedback({
      traceId: 'trace-1',
      outcome: 'success'
    });

    expect(logger.listFeedbackExamples()).toHaveLength(1);
    expect(logger.listFeedbackExamples('bug_fix')).toHaveLength(0);
  });
});
