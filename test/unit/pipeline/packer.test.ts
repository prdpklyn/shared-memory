import { describe, expect, it } from 'vitest';

import { BudgetPacker } from '../../../src/pipeline/packer.js';
import type { ScoredCandidate } from '../../../src/pipeline/types.js';

function createScoredCandidate(
  id: string,
  sourceType: ScoredCandidate['candidate']['sourceType'],
  tokenCount: number,
  score: number,
  embedding: number[] | null
): ScoredCandidate {
  return {
    candidate: {
      id,
      sourceType,
      content: id,
      tokenCount,
      embedding,
      scope: { level: 'global' },
      signals: {
        semanticSimilarity: score,
        decayScore: score,
        sessionRecency: 0,
        graphRank: 0,
        decisionValue: 0
      },
      provenance: {
        ingestionTime: '2026-03-22T00:00:00.000Z'
      }
    },
    score,
    utilityPerToken: score / tokenCount
  };
}

describe('BudgetPacker', () => {
  it('selects candidates that fit the token budget', () => {
    const packer = new BudgetPacker();
    const result = packer.pack([
      createScoredCandidate('a', 'memory', 60, 0.9, [1, 0]),
      createScoredCandidate('b', 'memory', 60, 0.8, [0, 1]),
      createScoredCandidate('c', 'memory', 60, 0.7, [0.5, 0.5])
    ], {
      tokenBudget: 120,
      diversityPenalty: 0.3,
      overlapThreshold: 0.7,
      sourceBudgetRatios: {
        memory: 1
      }
    });

    expect(result.selected).toHaveLength(2);
    expect(result.totalTokens).toBeLessThanOrEqual(120);
  });

  it('drops near-duplicate candidates when diversity penalty removes marginal gain', () => {
    const packer = new BudgetPacker();
    const result = packer.pack([
      createScoredCandidate('primary', 'memory', 50, 0.9, [1, 0]),
      createScoredCandidate('duplicate', 'memory', 50, 0.05, [0.99, 0.01])
    ], {
      tokenBudget: 200,
      diversityPenalty: 1,
      overlapThreshold: 0.7,
      sourceBudgetRatios: {}
    });

    expect(result.selected.map((item) => item.candidate.id)).toEqual(['primary']);
    expect(result.dropped).toHaveLength(1);
    expect(result.dropped[0]?.reason).toBe('diversity');
  });

  it('respects per-source token caps', () => {
    const packer = new BudgetPacker();
    const result = packer.pack([
      createScoredCandidate('memory-a', 'memory', 80, 0.9, [1, 0]),
      createScoredCandidate('memory-b', 'memory', 80, 0.8, [0, 1]),
      createScoredCandidate('session-a', 'session', 40, 0.7, [0.5, 0.5])
    ], {
      tokenBudget: 200,
      diversityPenalty: 0.3,
      overlapThreshold: 0.7,
      sourceBudgetRatios: {
        memory: 0.4,
        session: 0.4
      }
    });

    expect(new Set(result.selected.map((item) => item.candidate.id))).toEqual(
      new Set(['memory-a', 'session-a'])
    );
    expect(result.dropped[0]?.reason).toBe('source_cap');
  });

  it('records budget-based drop reasons for explainability', () => {
    const packer = new BudgetPacker();
    const result = packer.pack([
      createScoredCandidate('a', 'memory', 90, 0.9, [1, 0]),
      createScoredCandidate('b', 'memory', 90, 0.8, [0, 1])
    ], {
      tokenBudget: 100,
      diversityPenalty: 0.3,
      overlapThreshold: 0.7,
      sourceBudgetRatios: {
        memory: 1
      }
    });

    expect(result.selected.map((item) => item.candidate.id)).toEqual(['a']);
    expect(result.dropped).toHaveLength(1);
    expect(result.dropped[0]?.reason).toBe('budget');
    expect(result.dropped[0]?.remainingBudget).toBe(10);
  });
});
