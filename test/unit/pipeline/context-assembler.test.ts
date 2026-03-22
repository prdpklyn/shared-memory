import { describe, expect, it } from 'vitest';

import { ContextAssembler } from '../../../src/pipeline/context-assembler.js';
import { PositionOrderer } from '../../../src/pipeline/orderer.js';
import { BudgetPacker } from '../../../src/pipeline/packer.js';
import { AdaptiveScorer } from '../../../src/pipeline/scorer.js';
import { InMemoryTraceLogger } from '../../../src/pipeline/trace-logger.js';
import type { CandidateSource } from '../../../src/pipeline/types.js';

function createSource(
  sourceType: 'memory' | 'session',
  id: string,
  content: string,
  signalOverrides: Partial<Parameters<CandidateSource['generate']>[0]> = {}
): CandidateSource {
  void signalOverrides;
  return {
    name: `${sourceType}-source`,
    sourceType,
    async generate(request) {
      return [{
        id,
        sourceType,
        content,
        tokenCount: content.length,
        embedding: null,
        scope: request.scope,
        signals: {
          semanticSimilarity: sourceType === 'memory' ? 0.8 : 0.4,
          decayScore: sourceType === 'memory' ? 0.9 : 0.2,
          sessionRecency: sourceType === 'session' ? 1 : 0,
          graphRank: 0,
          decisionValue: sourceType === 'memory' ? 0.7 : 0.5
        },
        provenance: {
          ingestionTime: '2026-03-22T00:00:00.000Z'
        }
      }];
    }
  };
}

describe('ContextAssembler', () => {
  it('assembles candidates, orders them, and logs a trace', async () => {
    const traceLogger = new InMemoryTraceLogger();
    const assembler = new ContextAssembler({
      sources: [
        createSource('memory', 'memory-1', 'memory content'),
        createSource('session', 'session-1', 'session content')
      ],
      scorer: new AdaptiveScorer(),
      packer: new BudgetPacker(),
      orderer: new PositionOrderer(),
      traceLogger,
      getQueryEmbedding: async () => [1, 0]
    });

    const result = await assembler.assemble({
      query: 'auth fix',
      tokenBudget: 500,
      taskType: 'bug_fix',
      scope: {
        level: 'session',
        projectId: 'repo-a',
        sessionId: 'session-1'
      }
    });

    expect(result.items.length).toBeGreaterThan(0);
    expect(result.contextText).toContain('memory context');
    expect(result.footer).toContain('Task: bug_fix');
    expect(traceLogger.getLast()?.traceId).toBe(result.traceId);
    expect(traceLogger.getRecent(1)).toHaveLength(1);
  });
});
