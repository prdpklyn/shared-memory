import { describe, expect, it } from 'vitest';

import { buildPassiveFooter } from '../../../src/pipeline/footer.js';
import { buildPackMetadata, PositionOrderer } from '../../../src/pipeline/orderer.js';
import type { PackMetadata, PackResult, ScoredCandidate } from '../../../src/pipeline/types.js';

function createScoredCandidate(id: string, score: number): ScoredCandidate {
  return {
    candidate: {
      id,
      sourceType: 'memory',
      content: id,
      tokenCount: 50,
      embedding: null,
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
    utilityPerToken: score / 50
  };
}

describe('PositionOrderer', () => {
  it('keeps the top three scored items out of the middle third', () => {
    const orderer = new PositionOrderer();
    const selected = [
      createScoredCandidate('1', 0.9),
      createScoredCandidate('2', 0.8),
      createScoredCandidate('3', 0.7),
      createScoredCandidate('4', 0.6),
      createScoredCandidate('5', 0.5),
      createScoredCandidate('6', 0.4),
      createScoredCandidate('7', 0.3),
      createScoredCandidate('8', 0.2),
      createScoredCandidate('9', 0.1)
    ];
    const pack: PackResult = {
      selected,
      dropped: [],
      totalTokens: 450,
      budgetUsed: 0.45,
      droppedCount: 0,
      diversityScore: 0.7
    };
    const metadata = buildPackMetadata(selected, pack, { level: 'global' }, 'general', 10);
    const ordered = orderer.order(pack, metadata);

    const middleIds = ordered.items.slice(3, 6).map((item) => item.candidate.id);
    expect(middleIds).not.toContain('1');
    expect(middleIds).not.toContain('2');
    expect(middleIds).not.toContain('3');
  });
});

describe('buildPassiveFooter', () => {
  it('summarizes the pack metadata into a compact footer', () => {
    const metadata: PackMetadata = {
      totalTokens: 180,
      tokenBudget: 300,
      sourceBreakdown: {
        memory: { count: 2, tokens: 120 },
        graph: { count: 0, tokens: 0 },
        session: { count: 1, tokens: 60 },
        convention: { count: 0, tokens: 0 },
        custom: { count: 0, tokens: 0 }
      },
      topScore: 0.91,
      meanScore: 0.74,
      diversityScore: 0.65,
      scopeUsed: { level: 'session', projectId: 'repo-a', sessionId: 'session-1' },
      taskTypeUsed: 'bug_fix',
      retrievalLatencyMs: 42
    };

    const footer = buildPassiveFooter(metadata);
    expect(footer).toContain('2 memory, 1 session');
    expect(footer).toContain('project=repo-a');
    expect(footer).toContain('Task: bug_fix');
  });
});
