import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { GraphNodeRecord } from '../../../src/graph/graph-store.js';
import { GraphStore } from '../../../src/graph/graph-store.js';
import type { ArchivedMemoryChunk } from '../../../src/core/types.js';
import type { AssemblyInspectionSnapshot } from '../../../src/pipeline/context-assembler.js';
import { ConventionIngester } from '../../../src/pipeline/conventions/convention-ingester.js';
import { ContextInspector } from '../../../src/pipeline/inspector.js';
import { AdaptiveScorer } from '../../../src/pipeline/scorer.js';
import { InMemoryTraceLogger } from '../../../src/pipeline/trace-logger.js';
import { runMigrations } from '../../../src/storage/migrator.js';

describe('ContextInspector', () => {
  const directories: string[] = [];
  const databases: Database.Database[] = [];

  afterEach(() => {
    for (const db of databases) {
      db.close();
    }
    databases.length = 0;

    for (const directory of directories) {
      rmSync(directory, { recursive: true, force: true });
    }
    directories.length = 0;
  });

  it('exposes summary, candidate, pack, trace, graph, and convention views', async () => {
    const root = mkdtempSync(join(tmpdir(), 'inspector-'));
    directories.push(root);
    writeFileSync(join(root, 'CODEX.md'), '# Rules\nPrefer typed helpers.\n');

    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const graphStore = new GraphStore(db);
    const graphNode: GraphNodeRecord = {
      id: 'file:src/auth.ts',
      nodeType: 'file',
      name: 'auth.ts',
      filePath: 'src/auth.ts',
      language: 'typescript',
      symbols: ['authenticate'],
      contentHash: 'abc',
      searchText: 'auth authenticate middleware',
      graphRank: 0.9,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    graphStore.replaceFileGraph([graphNode], []);

    const traceLogger = new InMemoryTraceLogger();
    const scorer = new AdaptiveScorer();
    const conventionIngester = new ConventionIngester({
      projectRoot: root
    });
    const archivedChunks: ArchivedMemoryChunk[] = [{
      id: 'archived-1',
      memoryType: 'knowledge',
      tier: 2,
      pinned: false,
      scope: { level: 'global' },
      topic: 'old auth rule',
      cluster: 'REFERENCE',
      content: 'Old auth archive note',
      rawCharCount: 21,
      compressedContent: null,
      compressedCharCount: null,
      compressionStatus: 'complete',
      compressionRetries: 0,
      compressionError: null,
      compressedAt: null,
      embeddingStatus: 'complete',
      accessCount: 0,
      decayScore: 0.001,
      related: [],
      sourceIngester: 'unit-test',
      metadata: {},
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
      lastAccessedAt: null,
      archivedAt: '2026-03-22T00:00:00.000Z',
      archiveReason: 'stale_zero_access'
    }];

    const inspector = new ContextInspector({
      getRuntimeStats: () => ({
        projectId: 'repo-a',
        totalChunks: 3
      }),
      scorer,
      traceLogger,
      graphStore,
      conventionIngester,
      countArchived: () => 1,
      listArchived: (limit) => archivedChunks.slice(0, limit)
    });

    const scoredCandidate = {
      candidate: {
        id: 'memory-1',
        sourceType: 'memory' as const,
        content: 'Auth workflow summary',
        tokenCount: 12,
        embedding: null,
        scope: {
          level: 'project' as const,
          projectId: 'repo-a'
        },
        signals: {
          semanticSimilarity: 0.9,
          decayScore: 0.3,
          sessionRecency: 0.1,
          graphRank: 0,
          decisionValue: 0.4
        },
        provenance: {
          ingestionTime: new Date().toISOString(),
          topic: 'auth workflow'
        }
      },
      score: 0.92,
      utilityPerToken: 0.076
    };

    const snapshot: AssemblyInspectionSnapshot = {
      capturedAt: new Date().toISOString(),
      request: {
        query: 'auth workflow',
        tokenBudget: 200,
        taskType: 'follow_up',
        scope: {
          level: 'project',
          projectId: 'repo-a'
        }
      },
      candidates: [scoredCandidate.candidate],
      scoredCandidates: [scoredCandidate],
      packResult: {
        selected: [scoredCandidate],
        dropped: [],
        totalTokens: 12,
        budgetUsed: 0.06,
        droppedCount: 0,
        diversityScore: 1
      },
      orderedPack: {
        items: [scoredCandidate],
        metadata: {
          totalTokens: 12,
          sourceBreakdown: {
            memory: { count: 1, tokens: 12 }
          },
          topScore: 0.92,
          meanScore: 0.92,
          diversityScore: 1,
          scopeUsed: {
            level: 'project',
            projectId: 'repo-a'
          },
          taskTypeUsed: 'follow_up',
          retrievalLatencyMs: 15,
          tokenBudget: 200
        },
        traceId: 'trace-1',
        footer: 'footer',
        contextText: 'Auth workflow summary'
      }
    };

    inspector.recordAssembly(snapshot);
    traceLogger.logRetrieval({
      traceId: 'trace-1',
      sessionId: 'session-1',
      projectId: 'repo-a',
      timestamp: new Date().toISOString(),
      query: 'auth workflow',
      taskType: 'follow_up',
      packedItems: [{ id: 'memory-1', sourceType: 'memory', score: 0.92 }],
      packedFiles: [],
      totalTokens: 12,
      retrievalLatencyMs: 15
    });

    const summary = await inspector.inspect({ view: 'summary' });
    expect(summary.data.availableViews).toBeDefined();

    const candidates = await inspector.inspect({ view: 'candidates' });
    expect(candidates.data.found).toBe(true);
    expect(JSON.stringify(candidates.data.items)).toContain('"selected":true');
    expect(JSON.stringify(candidates.data.items)).toContain('selectionReason');

    const pack = await inspector.inspect({ view: 'pack' });
    expect(pack.data.found).toBe(true);
    expect(JSON.stringify(pack.data.items)).toContain('"position":1');
    expect(JSON.stringify(pack.data.droppedByReason)).toContain('{}');

    const traces = await inspector.inspect({ view: 'traces' });
    expect(JSON.stringify(traces.data.traces)).toContain('trace-1');

    const weights = await inspector.inspect({ view: 'weights' });
    expect(JSON.stringify(weights.data.profiles)).toContain('follow_up');

    const graph = await inspector.inspect({ view: 'graph' });
    expect(graph.data.nodeCount).toBe(1);
    expect(JSON.stringify(graph.data.topFiles)).toContain('src/auth.ts');

    const conventions = await inspector.inspect({ view: 'conventions' });
    expect(JSON.stringify(conventions.data.summary)).toContain('"fileCount":1');
    expect(JSON.stringify(conventions.data.chunks)).toContain('Prefer typed helpers');

    const archived = await inspector.inspect({ view: 'archived' });
    expect(JSON.stringify(archived.data)).toContain('stale_zero_access');
  });

  it('handles missing snapshots, filtered traces, truncation, and explicit hydration hooks', async () => {
    const root = mkdtempSync(join(tmpdir(), 'inspector-empty-'));
    directories.push(root);
    writeFileSync(
      join(root, 'CODEX.md'),
      [
        '# Rules',
        'Prefer typed helpers.',
        '',
        '## Tests',
        'Run auth tests.'
      ].join('\n')
    );

    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const graphStore = new GraphStore(db);
    graphStore.replaceFileGraph([
      {
        id: 'file:src/a.ts',
        nodeType: 'file',
        name: 'a.ts',
        filePath: 'src/a.ts',
        language: 'typescript',
        symbols: [],
        contentHash: 'a',
        searchText: 'alpha',
        graphRank: 0.5,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        id: 'file:src/b.ts',
        nodeType: 'file',
        name: 'b.ts',
        filePath: 'src/b.ts',
        language: 'typescript',
        symbols: [],
        contentHash: 'b',
        searchText: 'beta',
        graphRank: 0.5,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    ], []);

    const traceLogger = new InMemoryTraceLogger();
    traceLogger.logRetrieval({
      traceId: 'trace-1',
      sessionId: 'session-1',
      projectId: 'repo-a',
      timestamp: new Date().toISOString(),
      query: 'alpha',
      taskType: 'general',
      packedItems: [],
      packedFiles: [],
      totalTokens: 0,
      retrievalLatencyMs: 5
    });

    let hydrationCalls = 0;
    const inspector = new ContextInspector({
      getRuntimeStats: () => ({ projectId: 'repo-a', totalChunks: 0 }),
      scorer: new AdaptiveScorer(),
      traceLogger,
      graphStore,
      conventionIngester: new ConventionIngester({ projectRoot: root }),
      countArchived: () => 0,
      listArchived: () => [],
      ensureProjectHydrated: async () => {
        hydrationCalls += 1;
      }
    });

    const summary = await inspector.inspect({ view: 'summary' });
    expect(summary.data.lastTraceId).toBe('trace-1');
    expect(summary.data.snapshotHistoryCount).toBe(0);

    const candidates = await inspector.inspect({ view: 'candidates', traceId: 'missing' });
    expect(candidates.data.found).toBe(false);

    const pack = await inspector.inspect({ view: 'pack', traceId: 'missing' });
    expect(pack.data.found).toBe(false);

    const traces = await inspector.inspect({ view: 'traces', traceId: 'missing', limit: 1 });
    expect(traces.data.traceCount).toBe(0);

    const graph = await inspector.inspect({ view: 'graph', limit: 1 });
    expect(graph.data.topFilesTruncated).toBe(true);

    const conventions = await inspector.inspect({ view: 'conventions', limit: 1 });
    expect(conventions.data.chunksTruncated).toBe(true);
    expect(hydrationCalls).toBe(2);
  });

  it('keeps recent snapshot history and explains why candidates were dropped', async () => {
    const root = mkdtempSync(join(tmpdir(), 'inspector-history-'));
    directories.push(root);
    writeFileSync(join(root, 'CODEX.md'), '# Rules\nPrefer typed helpers.\n');

    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const inspector = new ContextInspector({
      getRuntimeStats: () => ({ projectId: 'repo-a', totalChunks: 2 }),
      scorer: new AdaptiveScorer(),
      traceLogger: new InMemoryTraceLogger(),
      graphStore: new GraphStore(db),
      conventionIngester: new ConventionIngester({ projectRoot: root }),
      countArchived: () => 0,
      listArchived: () => []
    });

    const selected = {
      candidate: {
        id: 'selected',
        sourceType: 'memory' as const,
        content: 'selected candidate',
        tokenCount: 40,
        embedding: null,
        scope: { level: 'project' as const, projectId: 'repo-a' },
        signals: {
          semanticSimilarity: 0.9,
          decayScore: 0.2,
          sessionRecency: 0,
          graphRank: 0,
          decisionValue: 0.1
        },
        provenance: { ingestionTime: new Date().toISOString() }
      },
      score: 0.9,
      utilityPerToken: 0.0225
    };
    const dropped = {
      candidate: {
        id: 'dropped',
        sourceType: 'graph' as const,
        content: 'dropped candidate',
        tokenCount: 80,
        embedding: null,
        scope: { level: 'project' as const, projectId: 'repo-a' },
        signals: {
          semanticSimilarity: 0.5,
          decayScore: 0.1,
          sessionRecency: 0,
          graphRank: 0.2,
          decisionValue: 0.1
        },
        provenance: { ingestionTime: new Date().toISOString() }
      },
      score: 0.5,
      utilityPerToken: 0.00625
    };

    inspector.recordAssembly({
      capturedAt: new Date().toISOString(),
      request: {
        query: 'first query',
        tokenBudget: 50,
        taskType: 'general',
        scope: { level: 'project', projectId: 'repo-a' }
      },
      candidates: [selected.candidate, dropped.candidate],
      scoredCandidates: [selected, dropped],
      packResult: {
        selected: [selected],
        dropped: [{
          candidateId: 'dropped',
          sourceType: 'graph',
          reason: 'budget',
          detail: 'Candidate would exceed the remaining token budget by 30 tokens.',
          tokenCount: 80,
          score: 0.5,
          utilityPerToken: 0.00625,
          remainingBudget: 10
        }],
        totalTokens: 40,
        budgetUsed: 0.8,
        droppedCount: 1,
        diversityScore: 1
      },
      orderedPack: {
        items: [selected],
        metadata: {
          totalTokens: 40,
          sourceBreakdown: { memory: { count: 1, tokens: 40 } },
          topScore: 0.9,
          meanScore: 0.9,
          diversityScore: 1,
          scopeUsed: { level: 'project', projectId: 'repo-a' },
          taskTypeUsed: 'general',
          retrievalLatencyMs: 20,
          tokenBudget: 50
        },
        traceId: 'trace-old',
        footer: 'footer',
        contextText: 'context'
      }
    });

    inspector.recordAssembly({
      capturedAt: new Date().toISOString(),
      request: {
        query: 'second query',
        tokenBudget: 60,
        taskType: 'follow_up',
        scope: { level: 'project', projectId: 'repo-a' }
      },
      candidates: [selected.candidate],
      scoredCandidates: [selected],
      packResult: {
        selected: [selected],
        dropped: [],
        totalTokens: 40,
        budgetUsed: 0.66,
        droppedCount: 0,
        diversityScore: 1
      },
      orderedPack: {
        items: [selected],
        metadata: {
          totalTokens: 40,
          sourceBreakdown: { memory: { count: 1, tokens: 40 } },
          topScore: 0.9,
          meanScore: 0.9,
          diversityScore: 1,
          scopeUsed: { level: 'project', projectId: 'repo-a' },
          taskTypeUsed: 'follow_up',
          retrievalLatencyMs: 10,
          tokenBudget: 60
        },
        traceId: 'trace-new',
        footer: 'footer',
        contextText: 'context'
      }
    });

    const summary = await inspector.inspect({ view: 'summary' });
    expect(JSON.stringify(summary.data.recentInspectableTraces)).toContain('trace-new');
    expect(JSON.stringify(summary.data.recentInspectableTraces)).toContain('trace-old');

    const oldCandidates = await inspector.inspect({ view: 'candidates', traceId: 'trace-old' });
    expect(JSON.stringify(oldCandidates.data)).toContain('"selectionReasonCode":"budget"');
    expect(JSON.stringify(oldCandidates.data)).toContain('"droppedCount":1');

    const oldPack = await inspector.inspect({ view: 'pack', traceId: 'trace-old' });
    expect(JSON.stringify(oldPack.data.droppedByReason)).toContain('"budget":1');
    expect(JSON.stringify(oldPack.data.droppedItems)).toContain('remaining token budget');
  });
});
