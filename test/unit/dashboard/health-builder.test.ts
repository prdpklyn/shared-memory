import { describe, expect, it } from 'vitest';

import {
  bucketFreshness,
  buildMemoryHealthReport,
  type MemoryHealthRuntime
} from '../../../src/dashboard/health-builder.js';

describe('health builder', () => {
  it('buckets freshness scores into the expected bands', () => {
    expect(bucketFreshness(0.95)).toBe('fresh');
    expect(bucketFreshness(0.62)).toBe('warm');
    expect(bucketFreshness(0.33)).toBe('watch');
    expect(bucketFreshness(0.05)).toBe('stale');
  });

  it('clamps out-of-range freshness values to the expected bands', () => {
    expect(bucketFreshness(Number.NaN)).toBe('stale');
    expect(bucketFreshness(1.5)).toBe('fresh');
    expect(bucketFreshness(-0.25)).toBe('stale');
  });

  it('summarizes flagged stale items and compression state', async () => {
    const runtime: MemoryHealthRuntime = {
      getStats: () => ({
        projectId: 'repo-a',
        totalChunks: 4,
        pendingCompression: 1,
        archivedChunkCount: 0,
        graphNodeCount: 2,
        graphEdgeCount: 1,
        hydration: {
          mode: 'warm' as const,
          lastHydratedAt: '2026-03-22T00:00:00.000Z',
          graph: {
            indexedFileCount: 2,
            edgeCount: 1,
            lastIndexedAt: '2026-03-22T00:00:00.000Z',
            changed: false
          },
          conventions: {
            fileCount: 1,
            chunkCount: 1,
            lastCollectedAt: '2026-03-22T00:00:00.000Z',
            changed: false
          },
          warmedEmbeddingCount: 1,
          recentSessionActionCount: 2
        }
      }),
      listActiveChunks: () => ([
        {
          id: 'fresh-1',
          memoryType: 'knowledge',
          tier: 2,
          pinned: false,
          scope: { level: 'project', projectId: 'repo-a' },
          topic: 'Fresh architecture note',
          cluster: 'ARCHITECTURE',
          content: 'Fresh architecture note content',
          rawCharCount: 31,
          compressedContent: null,
          compressedCharCount: null,
          compressionStatus: 'complete' as const,
          compressionRetries: 0,
          compressionError: null,
          compressedAt: null,
          embeddingStatus: 'complete' as const,
          accessCount: 6,
          decayScore: 0.92,
          related: [],
          sourceIngester: 'unit-test',
          metadata: {},
          createdAt: '2026-03-20T00:00:00.000Z',
          updatedAt: '2026-03-22T00:00:00.000Z',
          lastAccessedAt: '2026-03-22T00:00:00.000Z'
        },
        {
          id: 'watch-1',
          memoryType: 'knowledge',
          tier: 2,
          pinned: false,
          scope: { level: 'project', projectId: 'repo-a' },
          topic: 'Watch this chunk',
          cluster: 'PROJECTS',
          content: 'Watch this chunk content',
          rawCharCount: 24,
          compressedContent: null,
          compressedCharCount: null,
          compressionStatus: 'pending' as const,
          compressionRetries: 0,
          compressionError: null,
          compressedAt: null,
          embeddingStatus: 'pending' as const,
          accessCount: 1,
          decayScore: 0.41,
          related: [],
          sourceIngester: 'unit-test',
          metadata: {},
          createdAt: '2026-03-18T00:00:00.000Z',
          updatedAt: '2026-03-21T00:00:00.000Z',
          lastAccessedAt: '2026-03-21T00:00:00.000Z'
        },
        {
          id: 'stale-1',
          memoryType: 'knowledge',
          tier: 2,
          pinned: false,
          scope: { level: 'project', projectId: 'repo-a' },
          topic: 'Needs attention',
          cluster: 'DECISIONS',
          content: 'Needs attention content',
          rawCharCount: 23,
          compressedContent: null,
          compressedCharCount: null,
          compressionStatus: 'failed' as const,
          compressionRetries: 3,
          compressionError: 'fidelity too low',
          compressedAt: null,
          embeddingStatus: 'failed' as const,
          accessCount: 0,
          decayScore: 0.08,
          related: [],
          sourceIngester: 'unit-test',
          metadata: {},
          createdAt: '2026-02-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
          lastAccessedAt: '2026-02-01T00:00:00.000Z'
        },
        {
          id: 'warm-1',
          memoryType: 'project',
          tier: 1,
          pinned: true,
          scope: { level: 'project', projectId: 'repo-a' },
          topic: 'Pinned project note',
          cluster: 'PROJECTS',
          content: 'Pinned project note content',
          rawCharCount: 27,
          compressedContent: 'compressed',
          compressedCharCount: 10,
          compressionStatus: 'complete' as const,
          compressionRetries: 0,
          compressionError: null,
          compressedAt: '2026-03-21T00:00:00.000Z',
          embeddingStatus: 'complete' as const,
          accessCount: 2,
          decayScore: 0.63,
          related: [],
          sourceIngester: 'unit-test',
          metadata: {},
          createdAt: '2026-03-19T00:00:00.000Z',
          updatedAt: '2026-03-22T00:00:00.000Z',
          lastAccessedAt: '2026-03-21T00:00:00.000Z'
        }
      ])
    };

    const report = await buildMemoryHealthReport(runtime);

    expect(report.freshness.total).toBe(4);
    expect(report.freshness.fresh).toBe(1);
    expect(report.freshness.warm).toBe(1);
    expect(report.freshness.watch).toBe(1);
    expect(report.freshness.stale).toBe(1);
    expect(report.compression.complete).toBe(2);
    expect(report.compression.pending).toBe(1);
    expect(report.compression.failed).toBe(1);
    expect(report.flaggedItems.map((chunk) => chunk.topic)).toEqual(['Needs attention', 'Watch this chunk']);
    expect(report.flaggedItems[0]?.freshnessLabel).toContain('stale');
    expect(report.flaggedItems[0]?.qualityLabel).toContain('needs repair');
    expect(report.graph.freshnessLabel).toBe('fresh');
  });

  it('produces helpful labels for chunk summaries', async () => {
    const runtime: MemoryHealthRuntime = {
      getStats: () => ({
        projectId: 'repo-b',
        totalChunks: 1,
        hydration: {
          mode: 'cold' as const,
          lastHydratedAt: null,
          graph: {
            indexedFileCount: 0,
            edgeCount: 0,
            lastIndexedAt: null,
            changed: false
          },
          conventions: {
            fileCount: 0,
            chunkCount: 0,
            lastCollectedAt: null,
            changed: false
          },
          warmedEmbeddingCount: 0,
          recentSessionActionCount: 0
        }
      }),
      listActiveChunks: () => ([
        {
          id: 'chunk-1',
          memoryType: 'knowledge',
          tier: 2,
          pinned: false,
          scope: { level: 'global' },
          topic: 'Edge case',
          cluster: 'REFERENCE',
          content: 'Edge case content',
          rawCharCount: 17,
          compressedContent: null,
          compressedCharCount: null,
          compressionStatus: 'retry_wait' as const,
          compressionRetries: 1,
          compressionError: null,
          compressedAt: null,
          embeddingStatus: 'pending' as const,
          accessCount: 0,
          decayScore: 0.2,
          related: [],
          sourceIngester: 'unit-test',
          metadata: {},
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-02T00:00:00.000Z',
          lastAccessedAt: '2026-03-01T00:00:00.000Z'
        }
      ])
    };

    const report = await buildMemoryHealthReport(runtime);

    expect(report.chunks[0]?.freshnessBand).toBe('stale');
    expect(report.chunks[0]?.compressionLabel).toBe('retrying');
    expect(report.chunks[0]?.qualityLabel).toBe('stale + retrying');
    expect(report.chunks[0]?.actionHints).toContain('pin');
    expect(report.chunks[0]?.actionHints).toContain('archive');
  });

  it('labels pinned chunks and compressing items while tracking graph freshness variants', async () => {
    const pinnedRuntime: MemoryHealthRuntime = {
      getStats: () => ({
        projectId: 'repo-c',
        totalChunks: 2,
        archivedChunkCount: 0,
        graphNodeCount: 1,
        graphEdgeCount: 1,
        hydration: {
          mode: 'warm' as const,
          lastHydratedAt: '2026-03-22T00:00:00.000Z',
          graph: {
            indexedFileCount: 1,
            edgeCount: 1,
            lastIndexedAt: '2026-03-22T00:00:00.000Z',
            changed: true
          },
          conventions: {
            fileCount: 0,
            chunkCount: 0,
            lastCollectedAt: null,
            changed: false
          },
          warmedEmbeddingCount: 0,
          recentSessionActionCount: 0
        }
      }),
      listActiveChunks: () => ([
        {
          id: 'pinned-1',
          memoryType: 'project',
          tier: 1,
          pinned: true,
          scope: { level: 'project', projectId: 'repo-c' },
          topic: 'Pinned note',
          cluster: 'PROJECTS',
          content: 'Pinned note content',
          rawCharCount: 19,
          compressedContent: 'compressed',
          compressedCharCount: 10,
          compressionStatus: 'complete' as const,
          compressionRetries: 0,
          compressionError: null,
          compressedAt: '2026-03-22T00:00:00.000Z',
          embeddingStatus: 'complete' as const,
          accessCount: 0,
          decayScore: 1.2,
          related: [],
          sourceIngester: 'unit-test',
          metadata: {},
          createdAt: '2026-03-20T00:00:00.000Z',
          updatedAt: '2026-03-22T00:00:00.000Z',
          lastAccessedAt: null
        },
        {
          id: 'compressing-1',
          memoryType: 'knowledge',
          tier: 2,
          pinned: false,
          scope: { level: 'project', projectId: 'repo-c' },
          topic: 'Compressing note',
          cluster: 'REFERENCE',
          content: 'Compressing note content',
          rawCharCount: 24,
          compressedContent: null,
          compressedCharCount: null,
          compressionStatus: 'compressing' as const,
          compressionRetries: 0,
          compressionError: null,
          compressedAt: null,
          embeddingStatus: 'pending' as const,
          accessCount: 2,
          decayScore: 0.6,
          related: [],
          sourceIngester: 'unit-test',
          metadata: {},
          createdAt: '2026-03-20T00:00:00.000Z',
          updatedAt: '2026-03-22T00:00:00.000Z',
          lastAccessedAt: '2026-03-22T00:00:00.000Z'
        }
      ])
    };

    const pinnedReport = await buildMemoryHealthReport(pinnedRuntime);

    expect(pinnedReport.chunks[0]?.compressionLabel).toBe('anchored');
    expect(pinnedReport.chunks[0]?.qualityLabel).toBe('fresh + anchored');
    expect(pinnedReport.chunks[0]?.actionHints).toEqual(['refresh']);
    expect(pinnedReport.compression.pending).toBe(1);
    expect(pinnedReport.graph.freshnessLabel).toBe('watch');

    const unknownHydrationReport = await buildMemoryHealthReport({
      getStats: () => ({
        projectId: 'repo-d',
        totalChunks: 1,
        archivedChunkCount: 0,
        graphNodeCount: 0,
        graphEdgeCount: 0
      }),
      listActiveChunks: () => ([
        {
          id: 'chunk-unknown',
          memoryType: 'knowledge',
          tier: 2,
          pinned: false,
          scope: { level: 'global' },
          topic: 'Unknown hydration',
          cluster: 'REFERENCE',
          content: 'Unknown hydration content',
          rawCharCount: 25,
          compressedContent: null,
          compressedCharCount: null,
          compressionStatus: 'pending' as const,
          compressionRetries: 0,
          compressionError: null,
          compressedAt: null,
          embeddingStatus: 'pending' as const,
          accessCount: 0,
          decayScore: 0.1,
          related: [],
          sourceIngester: 'unit-test',
          metadata: {},
          createdAt: '2026-03-20T00:00:00.000Z',
          updatedAt: '2026-03-22T00:00:00.000Z',
          lastAccessedAt: null
        }
      ])
    });

    expect(unknownHydrationReport.graph.freshnessLabel).toBe('unknown');

    const idleHydrationReport = await buildMemoryHealthReport({
      getStats: () => ({
        projectId: 'repo-e',
        totalChunks: 1,
        archivedChunkCount: 0,
        graphNodeCount: 0,
        graphEdgeCount: 0,
        hydration: {
          mode: 'idle' as const,
          lastHydratedAt: null,
          graph: {
            indexedFileCount: 0,
            edgeCount: 0,
            lastIndexedAt: null,
            changed: false
          },
          conventions: {
            fileCount: 0,
            chunkCount: 0,
            lastCollectedAt: null,
            changed: false
          },
          warmedEmbeddingCount: 0,
          recentSessionActionCount: 0
        }
      }),
      listActiveChunks: () => ([
        {
          id: 'chunk-idle',
          memoryType: 'knowledge',
          tier: 2,
          pinned: false,
          scope: { level: 'global' },
          topic: 'Idle hydration',
          cluster: 'REFERENCE',
          content: 'Idle hydration content',
          rawCharCount: 22,
          compressedContent: null,
          compressedCharCount: null,
          compressionStatus: 'pending' as const,
          compressionRetries: 0,
          compressionError: null,
          compressedAt: null,
          embeddingStatus: 'pending' as const,
          accessCount: 0,
          decayScore: 0.1,
          related: [],
          sourceIngester: 'unit-test',
          metadata: {},
          createdAt: '2026-03-20T00:00:00.000Z',
          updatedAt: '2026-03-22T00:00:00.000Z',
          lastAccessedAt: null
        }
      ])
    });

    expect(idleHydrationReport.graph.freshnessLabel).toBe('cold');
  });
});
