import { describe, expect, it, vi } from 'vitest';

import { buildTimelinePayload } from '../../../src/dashboard/timeline-builder.js';
import type { MemoryChunk } from '../../../src/core/types.js';

function createChunk(overrides: Partial<MemoryChunk> = {}): MemoryChunk {
  return {
    id: 'chunk-default',
    memoryType: 'project',
    tier: 2,
    pinned: false,
    scope: { level: 'global' },
    topic: 'default',
    cluster: 'PROJECTS',
    content: 'content',
    rawCharCount: 7,
    compressedContent: null,
    compressedCharCount: null,
    compressionStatus: 'pending',
    compressionRetries: 0,
    compressionError: null,
    compressedAt: null,
    embeddingStatus: 'pending',
    accessCount: 0,
    decayScore: 1,
    related: [],
    sourceIngester: 'project-ingester',
    metadata: {},
    createdAt: '2026-03-22T09:00:00.000Z',
    updatedAt: '2026-03-22T09:00:00.000Z',
    lastAccessedAt: null,
    ...overrides
  };
}

describe('timeline builder', () => {
  it('orders timeline entries chronologically across mixed event sources', async () => {
    const runtime = {
      listSessionActions: vi.fn(() => [
        {
          id: 'action-1',
          scope: { level: 'session', sessionId: 'session-1', projectId: 'project-1' },
          actionType: 'decision',
          files: ['src/b.ts'],
          topic: 'follow-up',
          importance: 0.8,
          outcome: 'Use the new activity tab.',
          createdAt: '2026-03-22T10:00:00.000Z'
        }
      ]),
      listActiveChunks: vi.fn(() => [
        createChunk({
          id: 'chunk-1',
          topic: 'project brief',
          createdAt: '2026-03-22T09:00:00.000Z',
          compressedAt: '2026-03-22T09:30:00.000Z',
          compressedContent: 'compressed',
          compressedCharCount: 10,
          sourceIngester: 'project-ingester'
        })
      ]),
      inspect: vi.fn(async ({ view }) => {
        if (view === 'traces') {
          return {
            data: {
              traces: [
                {
                  traceId: 'trace-1',
                  timestamp: '2026-03-22T08:00:00.000Z',
                  query: 'first query',
                  taskType: 'bug_fix',
                  totalTokens: 111,
                  feedback: { outcome: 'success' }
                }
              ]
            }
          };
        }

        return {
          data: {
            archivedCount: 1,
            items: [
              {
                id: 'chunk-archived',
                topic: 'old memory',
                archivedAt: '2026-03-22T11:00:00.000Z',
                archiveReason: 'stale_zero_access'
              }
            ]
          }
        };
      })
    };

    const payload = await buildTimelinePayload(runtime as never, { limit: 20 });

    expect(payload.summary.totalEntries).toBeGreaterThanOrEqual(4);
    expect(payload.summary.sessionActionCount).toBe(1);
    expect(payload.summary.traceCount).toBe(1);
    expect(payload.entries.map((entry) => entry.timestamp)).toEqual([
      '2026-03-22T08:00:00.000Z',
      '2026-03-22T09:00:00.000Z',
      '2026-03-22T09:30:00.000Z',
      '2026-03-22T10:00:00.000Z',
      '2026-03-22T11:00:00.000Z',
      '2026-03-22T11:00:00.000Z'
    ]);
    expect(payload.entries.map((entry) => entry.kind)).toEqual([
      'trace',
      'ingestion',
      'compression',
      'session-action',
      'archive',
      'rebalance'
    ]);
    expect(payload.summary.latestTimestamp).toBe('2026-03-22T11:00:00.000Z');
  });

  it('uses warning/default fallbacks for misses and picks the newest archived item for rebalance', async () => {
    const runtime = {
      listSessionActions: vi.fn(() => []),
      listActiveChunks: vi.fn(() => [
        createChunk({
          id: 'chunk-a',
          topic: 'first chunk',
          createdAt: 'bad-date',
          compressedAt: '2026-03-22T09:30:00.000Z',
          compressedCharCount: 8,
          compressionStatus: 'failed'
        })
      ]),
      inspect: vi.fn(async ({ view }) => {
        if (view === 'traces') {
          return {
            data: {
              traces: [
                {
                  traceId: 'trace-miss',
                  timestamp: '2026-03-22T08:00:00.000Z',
                  query: 'Q'.repeat(140),
                  totalTokens: 33,
                  feedback: { outcome: 'miss' }
                }
              ]
            }
          };
        }

        return {
          data: {
            items: [
              {
                id: 'archive-1',
                archivedAt: 'bad-date'
              },
              {
                id: 'archive-2',
                topic: 'older',
                archiveReason: 'manual',
                archivedAt: '2026-03-22T10:00:00.000Z'
              },
              {
                id: 'archive-3',
                archivedAt: '2026-03-22T11:00:00.000Z'
              }
            ]
          }
        };
      })
    };

    const payload = await buildTimelinePayload(runtime as never, { limit: 10 });

    const missTrace = payload.entries.find((entry) => entry.id === 'trace:trace-miss');
    expect(missTrace?.tone).toBe('warning');
    expect(missTrace?.detail.endsWith('miss')).toBe(true);
    expect(missTrace?.detail.includes('...')).toBe(true);

    const fallbackArchive = payload.entries.find((entry) => entry.id === 'archive:archive-3');
    expect(fallbackArchive?.title).toBe('Archived memory chunk');
    expect(fallbackArchive?.detail).toBe('archived');

    const rebalance = payload.entries.find((entry) => entry.kind === 'rebalance');
    expect(rebalance?.id).toBe('rebalance:archive:archive-3');
    expect(rebalance?.timestamp).toBe('2026-03-22T11:00:00.000Z');
    expect(payload.summary.rebalanceCount).toBe(1);
  });
});
