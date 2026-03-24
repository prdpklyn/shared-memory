import { describe, expect, it, vi } from 'vitest';

import type { MemoryChunk } from '../../../src/core/types.js';
import {
  buildMemoryHealthReport,
  labelCompressionStatus,
  labelFreshness,
  labelQuality
} from '../../../src/dashboard/health-builder.js';
import {
  buildKnowledgeBriefing,
  loadKnowledgeBriefing,
  type KnowledgeRuntimeLike
} from '../../../src/dashboard/knowledge-builder.js';
import { parseSimulateRequestBody } from '../../../src/dashboard/simulate-handler.js';
import { buildTimelinePayload, sortTimelineEntries, type TimelineEntry } from '../../../src/dashboard/timeline-builder.js';

function createChunk(overrides: Partial<MemoryChunk> & {
  id: string;
  topic: string;
  cluster: MemoryChunk['cluster'];
}): MemoryChunk {
  return {
    id: overrides.id,
    memoryType: overrides.memoryType ?? 'knowledge',
    tier: overrides.tier ?? 2,
    pinned: overrides.pinned ?? false,
    scope: overrides.scope ?? { level: 'project', projectId: 'demo-project' },
    topic: overrides.topic,
    cluster: overrides.cluster,
    content: overrides.content ?? `${overrides.topic} primary sentence. Supporting detail follows for testing.`,
    rawCharCount: overrides.rawCharCount ?? 96,
    compressedContent: overrides.compressedContent ?? null,
    compressedCharCount: overrides.compressedCharCount ?? null,
    compressionStatus: overrides.compressionStatus ?? 'complete',
    compressionRetries: overrides.compressionRetries ?? 0,
    compressionError: overrides.compressionError ?? null,
    compressedAt: overrides.compressedAt ?? null,
    embeddingStatus: overrides.embeddingStatus ?? 'complete',
    accessCount: overrides.accessCount ?? 0,
    decayScore: overrides.decayScore ?? 0.5,
    related: overrides.related ?? [],
    sourceIngester: overrides.sourceIngester ?? 'unit-test',
    metadata: overrides.metadata ?? {},
    createdAt: overrides.createdAt ?? '2026-03-21T00:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-03-22T00:00:00.000Z',
    lastAccessedAt: overrides.lastAccessedAt ?? null
  };
}

describe('dashboard edge-case coverage', () => {
  it('falls back cleanly when knowledge inputs are partial or malformed', () => {
    const briefing = buildKnowledgeBriefing({
      stats: {
        projectId: 'demo-project'
      },
      chunks: [
        createChunk({
          id: 'global-1',
          topic: 'Global topic',
          cluster: 'REFERENCE',
          scope: { level: 'global' },
          content: 'Global topic sentence. Additional details should be ignored.'
        }),
        createChunk({
          id: 'session-1',
          topic: 'Session topic',
          cluster: 'ARCHITECTURE',
          scope: { level: 'session', projectId: 'demo-project', sessionId: 'session-1' },
          accessCount: 4,
          decayScore: 0.9,
          compressedContent: 'Compressed session topic. Extra text that should not appear.'
        })
      ],
      graph: {
        nodeCount: Number.NaN,
        edgeCount: Number.NaN,
        topFiles: [
          {
            filePath: 'src/a.ts',
            graphRank: -3,
            neighbors: ['src/b.ts']
          },
          {
            filePath: 'src/b.ts',
            language: 'ts',
            graphRank: 0.4,
            neighbors: []
          }
        ]
      },
      conventions: {
        summary: {
          fileCount: Number.NaN,
          chunkCount: Number.NaN
        },
        chunks: [
          {
            filePath: 'CLAUDE.md',
            priority: 'urgent' as 'high',
            kind: 'constraint',
            contentPreview: 'A'.repeat(180)
          }
        ]
      },
      generatedAt: '2026-03-22T00:00:00.000Z'
    });

    expect(briefing.project.provider).toBe('n/a');
    expect(briefing.project.graphNodeCount).toBe(0);
    expect(briefing.project.graphEdgeCount).toBe(0);
    expect(briefing.project.conventionFileCount).toBe(0);
    expect(briefing.project.conventionChunkCount).toBe(1);
    expect(briefing.clusters[0]?.items[0]?.scopeLabel).toBe('session-1');
    expect(briefing.clusters[1]?.items[0]?.scopeLabel).toBe('global');
    expect(briefing.conventionRules[0]?.priority).toBe('low');
    expect(briefing.conventionRules[0]?.sentence.endsWith('...')).toBe(true);
    expect(briefing.keyFiles.some((file) => file.language === 'n/a')).toBe(true);
    expect(briefing.keyFiles.some((file) => file.graphRank === 0)).toBe(true);
  });

  it('uses explicit scope and tolerates non-object inspect payloads when loading knowledge', async () => {
    const explicitScope = { level: 'global' } as const;
    const listActiveChunks = vi.fn(() => [
      createChunk({
        id: 'chunk-1',
        topic: 'Loaded topic',
        cluster: 'PROJECTS',
        scope: explicitScope
      })
    ]);

    const runtime: KnowledgeRuntimeLike = {
      getStats() {
        return {
          projectId: 'demo-project'
        };
      },
      listActiveChunks,
      async inspect({ view }) {
        return {
          data: view === 'graph' ? null : 'not-an-object'
        };
      }
    };

    const briefing = await loadKnowledgeBriefing(runtime, {
      scope: explicitScope,
      graphLimit: 3,
      conventionLimit: 2
    });

    expect(listActiveChunks).toHaveBeenCalledWith(explicitScope);
    expect(briefing.project.memoryCount).toBe(1);
    expect(briefing.keyFiles).toHaveLength(0);
    expect(briefing.conventionRules).toHaveLength(0);
  });

  it('labels health states across pinned, stale, and unknown graph scenarios', async () => {
    const pinnedChunk = createChunk({
      id: 'pinned',
      topic: 'Pinned chunk',
      cluster: 'PROJECTS',
      pinned: true,
      decayScore: 0.88
    });
    const retryChunk = createChunk({
      id: 'retry',
      topic: 'Retry chunk',
      cluster: 'DECISIONS',
      compressionStatus: 'retry_wait',
      decayScore: Number.NaN
    });
    const compressingChunk = createChunk({
      id: 'compressing',
      topic: 'Compressing chunk',
      cluster: 'WORKFLOWS',
      compressionStatus: 'compressing',
      decayScore: 0.3
    });

    expect(labelFreshness(Number.NaN)).toBe('stale (0%)');
    expect(labelCompressionStatus(pinnedChunk)).toBe('anchored');
    expect(labelCompressionStatus(compressingChunk)).toBe('compressing');
    expect(labelQuality(pinnedChunk)).toBe('fresh + anchored');
    expect(labelQuality(retryChunk)).toBe('stale + retrying');

    const report = await buildMemoryHealthReport({
      getStats() {
        return {
          projectId: 'demo-project',
          totalChunks: 3
        };
      },
      listActiveChunks() {
        return [pinnedChunk, retryChunk, compressingChunk];
      }
    });

    expect(report.graph.freshnessLabel).toBe('unknown');
    expect(report.flaggedItems.map((chunk) => chunk.id)).toEqual(['retry', 'compressing']);
    expect(report.compression.pending).toBe(1);
    expect(report.compression.retryWait).toBe(1);
  });

  it('normalizes simulate requests and rejects invalid payloads', () => {
    expect(() => parseSimulateRequestBody(null)).toThrow(/JSON object/);
    expect(() => parseSimulateRequestBody({ query: '   ' })).toThrow(/query is required/);

    expect(parseSimulateRequestBody({
      query: 'test query',
      taskType: 'not-real',
      tokenBudget: '-20'
    })).toEqual({
      query: 'test query',
      taskType: 'general',
      tokenBudget: 1200
    });

    expect(parseSimulateRequestBody({
      query: 'test query',
      taskType: 'architecture',
      tokenBudget: '44.8'
    })).toEqual({
      query: 'test query',
      taskType: 'architecture',
      tokenBudget: 44
    });
  });

  it('filters invalid timeline rows, skips rebalance when nothing archived, and sorts ties deterministically', async () => {
    const payload = await buildTimelinePayload({
      listSessionActions() {
        return [
          {
            id: 'action-1',
            scope: { level: 'session', sessionId: 's-1' },
            actionType: 'read',
            files: [],
            topic: undefined,
            importance: 0.2,
            outcome: undefined,
            createdAt: '2026-03-22T10:00:00.000Z'
          }
        ];
      },
      listActiveChunks() {
        return [
          createChunk({
            id: 'chunk-1',
            topic: 'Chunk one',
            cluster: 'ARCHITECTURE',
            createdAt: '2026-03-22T09:00:00.000Z'
          }),
          createChunk({
            id: 'chunk-2',
            topic: 'Chunk two',
            cluster: 'ARCHITECTURE',
            createdAt: 'not-a-date',
            compressedAt: '2026-03-22T09:30:00.000Z',
            compressionStatus: 'failed',
            compressedCharCount: 12
          })
        ];
      },
      async inspect({ view }: { view: 'traces' | 'archived'; limit?: number }) {
        if (view === 'traces') {
          return {
            data: {
              traces: [
                { traceId: 'trace-1', query: 'missing timestamp' },
                {
                  traceId: 'trace-2',
                  timestamp: '2026-03-22T08:00:00.000Z',
                  query: 'valid trace',
                  taskType: 'general',
                  totalTokens: 12
                }
              ]
            }
          };
        }

        return {
          data: {
            items: [
              { id: 'missing-archived-at' }
            ]
          }
        };
      }
    } as never, {
      limit: 1_000,
      sessionActionLimit: 1_000,
      traceLimit: 1_000,
      activeChunkLimit: 1_000,
      archivedLimit: 1_000
    });

    expect(payload.summary.traceCount).toBe(2);
    expect(payload.summary.archiveCount).toBe(1);
    expect(payload.summary.rebalanceCount).toBe(0);
    expect(payload.entries.some((entry) => entry.kind === 'trace' && entry.id === 'trace:trace-2')).toBe(true);
    expect(payload.entries.some((entry) => entry.kind === 'trace' && entry.id === 'trace:trace-1')).toBe(false);
    expect(payload.entries.some((entry) => entry.kind === 'compression' && entry.tone === 'warning')).toBe(true);
    expect(payload.entries.some((entry) => entry.kind === 'session-action' && entry.detail.includes('no files recorded'))).toBe(true);

    const sorted = sortTimelineEntries([
      {
        id: 'b',
        kind: 'trace',
        timestamp: '2026-03-22T10:00:00.000Z',
        title: '',
        detail: ''
      },
      {
        id: 'a',
        kind: 'archive',
        timestamp: '2026-03-22T10:00:00.000Z',
        title: '',
        detail: ''
      },
      {
        id: 'c',
        kind: 'trace',
        timestamp: 'bad-date',
        title: '',
        detail: ''
      }
    ] satisfies TimelineEntry[]);

    expect(sorted.map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
  });
});
