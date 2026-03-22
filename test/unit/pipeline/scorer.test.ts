import { describe, expect, it } from 'vitest';

import { AdaptiveScorer } from '../../../src/pipeline/scorer.js';
import type { Candidate } from '../../../src/pipeline/types.js';

function createCandidate(
  id: string,
  overrides: Partial<Candidate['signals']> = {},
  tokenCount = 100
): Candidate {
  return {
    id,
    sourceType: 'memory',
    content: `content-${id}`,
    tokenCount,
    embedding: null,
    scope: { level: 'global' },
    signals: {
      semanticSimilarity: 0.5,
      decayScore: 0.5,
      sessionRecency: 0.5,
      graphRank: 0.5,
      decisionValue: 0.5,
      ...overrides
    },
    provenance: {
      ingestionTime: '2026-03-22T00:00:00.000Z'
    }
  };
}

describe('AdaptiveScorer', () => {
  it('scores candidates differently across task profiles', () => {
    const scorer = new AdaptiveScorer();
    const sessionHeavy = createCandidate('session-heavy', {
      sessionRecency: 1,
      semanticSimilarity: 0.1,
      decisionValue: 0.1,
      decayScore: 0.1
    });
    const architectureHeavy = createCandidate('architecture-heavy', {
      decisionValue: 1,
      decayScore: 1,
      semanticSimilarity: 0.1,
      sessionRecency: 0.1
    });

    const followUp = scorer.score([architectureHeavy, sessionHeavy], 'follow_up');
    const architecture = scorer.score([architectureHeavy, sessionHeavy], 'architecture');

    expect(followUp[0]?.candidate.id).toBe('session-heavy');
    expect(architecture[0]?.candidate.id).toBe('architecture-heavy');
  });

  it('computes utility per token from score and token count', () => {
    const scorer = new AdaptiveScorer();
    const small = createCandidate('small', { semanticSimilarity: 1 }, 20);
    const large = createCandidate('large', { semanticSimilarity: 1 }, 200);

    const scored = scorer.score([large, small], 'general');
    const byId = new Map(scored.map((entry) => [entry.candidate.id, entry]));
    expect(byId.get('small')?.score).toBeCloseTo(byId.get('large')?.score ?? 0, 10);
    expect((byId.get('small')?.utilityPerToken ?? 0)).toBeGreaterThan(byId.get('large')?.utilityPerToken ?? 0);
  });

  it('applies learned task-type weight updates', () => {
    const scorer = new AdaptiveScorer();
    const before = scorer.getWeights('follow_up');

    scorer.applyLearnedWeights({
      follow_up: {
        sessionRecency: 0.7,
        semanticSimilarity: 0.1,
        graphRank: 0.1,
        decisionValue: 0.05,
        decayScore: 0.05
      }
    });

    const after = scorer.getWeights('follow_up');
    expect(after.sessionRecency).toBeGreaterThan(before.sessionRecency);
    expect(after.semanticSimilarity).toBeLessThan(before.semanticSimilarity);
  });
});
