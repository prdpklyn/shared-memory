import { describe, expect, it } from 'vitest';

import { buildPackMetadata, PositionOrderer } from '../../../src/pipeline/orderer.js';
import type { PackResult, ScoredCandidate } from '../../../src/pipeline/types.js';

function createItem(score: number, id = `item-${score}`): ScoredCandidate {
  return {
    score,
    utilityPerToken: score,
    candidate: {
      id,
      sourceType: 'memory',
      content: id,
      tokenCount: 10,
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
        ingestionTime: new Date(0).toISOString(),
        topic: id,
        sourceId: id
      }
    }
  };
}

describe('PositionOrderer', () => {
  it('keeps the top three scored items out of the middle third', () => {
    const orderer = new PositionOrderer();
    const selected = [9, 8, 7, 6, 5, 4, 3, 2, 1].map((score) => createItem(score));
    const pack: PackResult = {
      selected,
      dropped: [],
      totalTokens: 90,
      budgetUsed: 0.45,
      droppedCount: 0,
      diversityScore: 0.8
    };

    const metadata = buildPackMetadata(selected, pack, { level: 'global' }, 'general', 10);
    const ordered = orderer.order(pack, metadata);

    const ids = ordered.items.map((item) => item.candidate.id);
    const middle = ids.slice(3, 6);
    expect(middle).not.toContain('item-9');
    expect(middle).not.toContain('item-8');
    expect(middle).not.toContain('item-7');
    expect(ordered.metadata.totalTokens).toBe(90);
  });
});
