import { describe, expect, it } from 'vitest';

import {
  COMPRESSION_STATUSES,
  matchesMemoryScope,
  normalizeMemoryScope,
  type MemoryChunk,
  type CompressionStatus,
  VALID_TRANSITIONS
} from '../../../src/core/types.js';

const createChunk = (compressionRetries: number): MemoryChunk => ({
  id: 'chunk-1',
  memoryType: 'profile',
  tier: 1,
  pinned: false,
  scope: { level: 'global' },
  topic: 'topic',
  cluster: 'PERSONAL',
  content: 'content',
  rawCharCount: 7,
  compressedContent: null,
  compressedCharCount: null,
  compressionStatus: 'compressing',
  compressionRetries,
  compressionError: null,
  compressedAt: null,
  embeddingStatus: 'pending',
  accessCount: 0,
  decayScore: 1,
  related: [],
  sourceIngester: 'test',
  metadata: {},
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  lastAccessedAt: null
});

describe('VALID_TRANSITIONS', () => {
  it('has no duplicate from+to transition pairs', () => {
    const transitionPairs = VALID_TRANSITIONS.map((transition) => `${transition.from}->${transition.to}`);
    const uniquePairs = new Set(transitionPairs);

    expect(uniquePairs.size).toBe(VALID_TRANSITIONS.length);
  });

  it('covers every compression status as from or to', () => {
    const statusesInTransitions = new Set<CompressionStatus>();

    for (const transition of VALID_TRANSITIONS) {
      statusesInTransitions.add(transition.from);
      statusesInTransitions.add(transition.to);
    }

    for (const status of COMPRESSION_STATUSES) {
      expect(statusesInTransitions.has(status)).toBe(true);
    }
  });

  it('enforces retry guards for compressing transitions', () => {
    const retryTransition = VALID_TRANSITIONS.find(
      (transition) => transition.from === 'compressing' && transition.to === 'retry_wait'
    );
    const failedTransition = VALID_TRANSITIONS.find(
      (transition) => transition.from === 'compressing' && transition.to === 'failed'
    );

    expect(retryTransition?.guard).toBeTypeOf('function');
    expect(failedTransition?.guard).toBeTypeOf('function');

    if (!retryTransition?.guard || !failedTransition?.guard) {
      throw new Error('Missing transition guard.');
    }

    const baseChunk = createChunk(2);
    expect(retryTransition.guard(baseChunk)).toBe(true);
    expect(failedTransition.guard(baseChunk)).toBe(false);

    const retriedChunk = createChunk(3);
    expect(retryTransition.guard(retriedChunk)).toBe(false);
    expect(failedTransition.guard(retriedChunk)).toBe(true);
  });
});

describe('memory scope helpers', () => {
  it('defaults missing scope to global and validates required identifiers', () => {
    expect(normalizeMemoryScope(undefined)).toEqual({ level: 'global' });
    expect(normalizeMemoryScope({ level: 'project', projectId: 'alpha' })).toEqual({
      level: 'project',
      projectId: 'alpha',
      sessionId: undefined
    });

    expect(() => normalizeMemoryScope({ level: 'project' })).toThrow(/projectId/i);
    expect(() => normalizeMemoryScope({ level: 'session' })).toThrow(/sessionId/i);
    expect(() => normalizeMemoryScope({ level: 'project', projectId: '   ' })).toThrow(/non-empty/i);
  });

  it('supports exact and visible scope matching', () => {
    const globalScope = { level: 'global' } as const;
    const projectScope = { level: 'project', projectId: 'alpha' } as const;
    const sessionScope = { level: 'session', projectId: 'alpha', sessionId: 'session-1' } as const;
    const sessionOnlyScope = { level: 'session', sessionId: 'session-1' } as const;

    expect(matchesMemoryScope(globalScope)).toBe(true);
    expect(matchesMemoryScope(globalScope, { scope: globalScope, visibility: 'exact' })).toBe(true);
    expect(matchesMemoryScope(sessionScope, { scope: sessionOnlyScope, visibility: 'exact' })).toBe(true);
    expect(matchesMemoryScope(globalScope, { scope: globalScope, visibility: 'visible' })).toBe(true);
    expect(matchesMemoryScope(globalScope, { scope: projectScope, visibility: 'visible' })).toBe(true);
    expect(matchesMemoryScope(projectScope, { scope: projectScope, visibility: 'visible' })).toBe(true);
    expect(matchesMemoryScope(sessionScope, { scope: sessionScope, visibility: 'visible' })).toBe(true);
    expect(matchesMemoryScope(sessionScope, { scope: projectScope, visibility: 'visible' })).toBe(false);
    expect(matchesMemoryScope(projectScope, { scope: sessionScope, visibility: 'visible' })).toBe(true);
  });
});
