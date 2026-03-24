import { describe, expect, it } from 'vitest';

import type { MemoryChunk } from '../../../src/core/types.js';
import {
  buildKnowledgeBriefing,
  loadKnowledgeBriefing,
  type KnowledgeBriefingInput,
  type KnowledgeRuntimeLike
} from '../../../src/dashboard/knowledge-builder.js';

function makeChunk(overrides: Partial<MemoryChunk> & { id: string; topic: string; cluster: MemoryChunk['cluster'] }): MemoryChunk {
  return {
    id: overrides.id,
    memoryType: overrides.memoryType ?? 'project',
    tier: overrides.tier ?? 2,
    pinned: overrides.pinned ?? false,
    scope: overrides.scope ?? { level: 'project', projectId: 'demo' },
    topic: overrides.topic,
    cluster: overrides.cluster,
    content: overrides.content ?? `${overrides.topic} content. Additional details follow.`,
    rawCharCount: overrides.rawCharCount ?? 80,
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
    sourceIngester: overrides.sourceIngester ?? 'test',
    metadata: overrides.metadata ?? {},
    createdAt: overrides.createdAt ?? '2026-03-21T00:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-03-21T00:00:00.000Z',
    lastAccessedAt: overrides.lastAccessedAt ?? null
  };
}

describe('knowledge builder', () => {
  it('returns an empty briefing when no knowledge is available', () => {
    const briefing = buildKnowledgeBriefing({
      stats: {
        projectId: 'demo',
        llmProvider: 'local',
        totalChunks: 0,
        graphNodeCount: 0,
        archivedChunkCount: 0
      },
      chunks: [],
      graph: {
        nodeCount: 0,
        edgeCount: 0,
        topFiles: []
      },
      conventions: {
        summary: {
          fileCount: 0,
          chunkCount: 0,
          lastCollectedAt: null,
          changed: false
        },
        chunks: []
      },
      generatedAt: '2026-03-22T00:00:00.000Z'
    });

    expect(briefing.empty).toBe(true);
    expect(briefing.clusters).toHaveLength(0);
    expect(briefing.conventionRules).toHaveLength(0);
    expect(briefing.keyFiles).toHaveLength(0);
    expect(briefing.project.projectId).toBe('demo');
  });

  it('groups memories by cluster and ranks files and rules for a project briefing', () => {
    const briefing = buildKnowledgeBriefing({
      stats: {
        projectId: 'demo',
        llmProvider: 'local',
        totalChunks: 4,
        graphNodeCount: 3,
        archivedChunkCount: 1
      },
      chunks: [
        makeChunk({
          id: '1',
          topic: 'Scope filtering',
          cluster: 'ARCHITECTURE',
          accessCount: 9,
          decayScore: 0.9,
          content: 'Scope filtering keeps project writes isolated and session reads visible.'
        }),
        makeChunk({
          id: '2',
          topic: 'Knowledge route',
          cluster: 'ARCHITECTURE',
          accessCount: 4,
          decayScore: 0.8,
          content: 'The knowledge route should summarize memories for human readers.'
        }),
        makeChunk({
          id: '3',
          topic: 'Release checklist',
          cluster: 'WORKFLOWS',
          accessCount: 3,
          decayScore: 0.7,
          content: 'Run the release checklist before publishing the dashboard.'
        }),
        makeChunk({
          id: '4',
          topic: 'Decision log',
          cluster: 'DECISIONS',
          accessCount: 2,
          decayScore: 0.6,
          content: 'We decided to prefer readable project briefings over raw component dumps.'
        })
      ],
      graph: {
        nodeCount: 3,
        edgeCount: 2,
        topFiles: [
          {
            filePath: 'src/dashboard/server.ts',
            language: 'ts',
            graphRank: 0.92,
            neighbors: ['src/dashboard/knowledge-builder.ts', 'src/mcp/runtime.ts']
          },
          {
            filePath: 'src/mcp/runtime.ts',
            language: 'ts',
            graphRank: 0.71,
            neighbors: ['src/storage/memory-store.ts']
          },
          {
            filePath: 'src/storage/memory-store.ts',
            language: 'ts',
            graphRank: 0.35,
            neighbors: []
          }
        ]
      },
      conventions: {
        summary: {
          fileCount: 2,
          chunkCount: 3,
          lastCollectedAt: '2026-03-22T00:00:00.000Z',
          changed: true
        },
        chunks: [
          {
            filePath: 'CLAUDE.md',
            priority: 'high',
            kind: 'constraint',
            title: 'Testing',
            contentPreview: 'Always run auth regression tests before release.',
            sourceFiles: ['CLAUDE.md']
          },
          {
            filePath: '.cursorrules',
            priority: 'medium',
            kind: 'workflow',
            title: 'Release flow',
            contentPreview: 'Use the release checklist before publishing.',
            sourceFiles: ['.cursorrules']
          },
          {
            filePath: 'CODEX.md',
            priority: 'low',
            kind: 'reference',
            title: 'Notes',
            contentPreview: 'Keep the dashboard readable for community users.',
            sourceFiles: ['CODEX.md']
          }
        ]
      },
      generatedAt: '2026-03-22T00:00:00.000Z'
    });

    expect(briefing.empty).toBe(false);
    expect(briefing.clusters.map((cluster) => cluster.cluster)).toEqual(['ARCHITECTURE', 'DECISIONS', 'WORKFLOWS']);
    expect(briefing.clusters[0]?.items[0]?.topic).toBe('Scope filtering');
    expect(briefing.clusters[0]?.summary).toContain('Scope filtering');
    expect(briefing.conventionRules[0]?.priority).toBe('high');
    expect(briefing.conventionRules[0]?.sentence).toContain('Always run auth regression tests before release.');
    expect(briefing.keyFiles[0]?.filePath).toBe('src/dashboard/server.ts');
    expect(briefing.keyFiles[0]?.barWidth).toBeGreaterThan(briefing.keyFiles[1]?.barWidth ?? 0);
  });

  it('can load a briefing from the public runtime surface', async () => {
    const runtime: KnowledgeRuntimeLike = {
      getStats() {
        return {
          projectId: 'demo',
          llmProvider: 'local',
          totalChunks: 1,
          graphNodeCount: 1,
          archivedChunkCount: 0
        };
      },
      listActiveChunks() {
        return [
          makeChunk({
            id: '1',
            topic: 'Scope filtering',
            cluster: 'ARCHITECTURE',
            accessCount: 2
          })
        ];
      },
      async inspect(request) {
        if (request.view === 'graph') {
          return {
            data: {
              nodeCount: 1,
              edgeCount: 0,
              topFiles: [
                {
                  filePath: 'src/mcp/runtime.ts',
                  language: 'ts',
                  graphRank: 1,
                  neighbors: []
                }
              ]
            }
          };
        }

        return {
          data: {
            summary: {
              fileCount: 1,
              chunkCount: 1,
              lastCollectedAt: '2026-03-22T00:00:00.000Z',
              changed: true
            },
            chunks: [
              {
                filePath: 'CLAUDE.md',
                priority: 'high',
                kind: 'constraint',
                title: 'Testing',
                contentPreview: 'Always run tests.'
              }
            ]
          }
        };
      }
    };

    const briefing = await loadKnowledgeBriefing(runtime);

    expect(briefing.project.projectId).toBe('demo');
    expect(briefing.clusters).toHaveLength(1);
    expect(briefing.conventionRules).toHaveLength(1);
    expect(briefing.keyFiles).toHaveLength(1);
  });

  it('falls back cleanly on malformed graph and convention data', () => {
    const briefing = buildKnowledgeBriefing({
      stats: {
        projectId: 'demo',
        llmProvider: 'local',
        totalChunks: 3,
        graphNodeCount: Number.NaN,
        archivedChunkCount: Number.NaN
      },
      chunks: [
        makeChunk({
          id: 'global',
          topic: 'Global note',
          cluster: 'ARCHITECTURE',
          scope: { level: 'global' },
          accessCount: 7,
          decayScore: 0.92,
          compressedContent:
            'This compressed summary is intentionally long so the preview text has to be truncated before it fits inside the card and it keeps going with extra detail, even more filler, and enough words to exceed the preview limit comfortably, so there is no doubt the preview must be shortened'
        }),
        makeChunk({
          id: 'project',
          topic: 'Project note',
          cluster: 'ARCHITECTURE',
          scope: { level: 'project', projectId: 'demo' },
          accessCount: 7,
          decayScore: 0.92,
          updatedAt: '2026-03-22T00:00:00.000Z',
          content: 'Project note. Extra details are here.'
        }),
        makeChunk({
          id: 'session',
          topic: 'Session note',
          cluster: 'ARCHITECTURE',
          scope: { level: 'session', projectId: 'demo', sessionId: 'session-1' },
          accessCount: 7,
          decayScore: 0.92,
          updatedAt: '2026-03-20T00:00:00.000Z',
          content: 'Session note. More context.'
        })
      ],
      graph: {
        nodeCount: Number.NaN,
        edgeCount: Number.NaN,
        topFiles: [
          {
            filePath: 'src/a.ts',
            graphRank: 0.5,
            neighbors: 'invalid' as unknown as string[]
          },
          {
            filePath: 'src/b.ts',
            graphRank: -2,
            neighbors: ['src/a.ts']
          }
        ]
      },
      conventions: {
        summary: {
          fileCount: Number.NaN,
          chunkCount: Number.NaN,
          lastCollectedAt: null,
          changed: false
        },
        chunks: [
          {
            filePath: 'README.md',
            priority: 'unexpected' as unknown as 'high',
            kind: 'rule',
            contentPreview: 'Malformed convention data should still produce a readable sentence.',
            sourceFiles: undefined
          }
        ]
      },
      generatedAt: '2026-03-22T00:00:00.000Z'
    } satisfies KnowledgeBriefingInput);

    const itemsByTopic = new Map(
      briefing.clusters[0]?.items.map((item) => [item.topic, item]) ?? []
    );

    expect(briefing.clusters[0]?.label).toBe('Architecture');
    expect(itemsByTopic.get('Global note')?.scopeLabel).toBe('global');
    expect(itemsByTopic.get('Project note')?.scopeLabel).toBe('demo');
    expect(itemsByTopic.get('Session note')?.scopeLabel).toBe('session-1');
    expect(itemsByTopic.get('Global note')?.preview).toHaveLength(142);
    expect(itemsByTopic.get('Global note')?.preview.endsWith('...')).toBe(true);
    expect(briefing.conventionRules[0]?.priority).toBe('low');
    expect(briefing.conventionRules[0]?.sentence).toContain('Malformed convention data should still produce a readable sentence.');
    expect(briefing.keyFiles[0]?.filePath).toBe('src/a.ts');
    expect(briefing.keyFiles[0]?.language).toBe('n/a');
    expect(briefing.keyFiles[1]?.barWidth).toBe(12);
    expect(briefing.project.graphNodeCount).toBe(0);
    expect(briefing.project.conventionFileCount).toBe(0);
    expect(briefing.project.conventionChunkCount).toBe(1);
  });

  it('filters out non-sentence convention content like code blocks and ASCII art', () => {
    const briefing = buildKnowledgeBriefing({
      stats: { projectId: 'demo', llmProvider: 'local', totalChunks: 0, graphNodeCount: 0, archivedChunkCount: 0 },
      chunks: [],
      graph: {
        nodeCount: 2,
        edgeCount: 0,
        topFiles: [
          { filePath: 'src/a.ts', language: 'ts', graphRank: 0.5, neighbors: ['src/b.ts'] },
          { filePath: 'src/b.ts', language: 'ts', graphRank: 0.5, neighbors: [] }
        ]
      },
      conventions: {
        summary: { fileCount: 1, chunkCount: 7, lastCollectedAt: null, changed: false },
        chunks: [
          {
            filePath: 'agent.md',
            priority: 'high',
            kind: 'constraint',
            contentPreview: '```\n┌──────────┐\n│ TIER 0 │\n└──────────┘\n```',
            sourceFiles: ['agent.md']
          },
          {
            filePath: 'agent.md',
            priority: 'high',
            kind: 'constraint',
            contentPreview: '| Col A | Col B | Col C | Col D |\n| --- | --- | --- | --- |',
            sourceFiles: ['agent.md']
          },
          {
            filePath: 'agent.md',
            priority: 'high',
            kind: 'checklist',
            contentPreview: '- [ ] Run unit tests\n- [x] Update types\n- [ ] Check coverage',
            sourceFiles: ['agent.md']
          },
          {
            filePath: 'agent.md',
            priority: 'high',
            kind: 'constraint',
            title: 'Memory Architecture',
            contentPreview: '',
            sourceFiles: ['agent.md']
          },
          {
            filePath: 'agent.md',
            priority: 'medium',
            kind: 'workflow',
            title: 'Release Flow',
            contentPreview: 'Always validate **fidelity scores** before merging compression results.',
            sourceFiles: ['agent.md']
          },
          {
            filePath: 'agent.md',
            priority: 'low',
            kind: 'reference',
            title: 'Tier Diagram',
            contentPreview: '→→→ │ step1 │ step2 │→→→',
            sourceFiles: ['agent.md']
          },
          {
            filePath: 'agent.md',
            priority: 'low',
            kind: 'reference',
            contentPreview: '≈≈≈ $$$ %%% ### ~~~',
            sourceFiles: ['agent.md']
          }
        ]
      },
      generatedAt: '2026-03-22T00:00:00.000Z'
    });

    const sentences = briefing.conventionRules.map((r) => r.sentence);
    expect(sentences).not.toContain('constraint');
    expect(sentences).not.toContain('checklist');

    const workflowRule = briefing.conventionRules.find((r) => r.kind === 'workflow');
    expect(workflowRule?.sentence).toContain('Always validate fidelity scores before merging compression results');

    const emptyRule = briefing.conventionRules.find((r) => r.sentence === 'Memory Architecture');
    expect(emptyRule).toBeDefined();

    const pipeRule = briefing.conventionRules.find((r) => r.sentence === 'Tier Diagram');
    expect(pipeRule).toBeDefined();

    expect(briefing.keyFiles[0]?.filePath).toBe('src/a.ts');
    expect(briefing.keyFiles[1]?.filePath).toBe('src/b.ts');
  });

  it('returns empty knowledge when inspect payloads are not objects', async () => {
    const runtime: KnowledgeRuntimeLike = {
      getStats() {
        return {
          projectId: 'demo',
          llmProvider: 'local',
          totalChunks: 0,
          graphNodeCount: 0,
          archivedChunkCount: 0
        };
      },
      listActiveChunks() {
        return [];
      },
      async inspect() {
        return {
          data: 'not-an-object'
        };
      }
    };

    const briefing = await loadKnowledgeBriefing(runtime);

    expect(briefing.empty).toBe(true);
    expect(briefing.clusters).toHaveLength(0);
    expect(briefing.conventionRules).toHaveLength(0);
    expect(briefing.keyFiles).toHaveLength(0);
    expect(briefing.project.graphNodeCount).toBe(0);
    expect(briefing.project.conventionFileCount).toBe(0);
  });
});
