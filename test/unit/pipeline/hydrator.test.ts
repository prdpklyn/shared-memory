import Database from 'better-sqlite3';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { GraphStore } from '../../../src/graph/graph-store.js';
import { IncrementalGraphIndexer } from '../../../src/graph/incremental-indexer.js';
import { ConventionIngester } from '../../../src/pipeline/conventions/convention-ingester.js';
import { ContextHydrator } from '../../../src/pipeline/hydrator.js';
import { SessionLog } from '../../../src/pipeline/session-log.js';
import { EmbeddingCache } from '../../../src/storage/embedding-cache.js';
import { runMigrations } from '../../../src/storage/migrator.js';
import { MemoryStore } from '../../../src/storage/memory-store.js';

type MemoryChunkInput = Parameters<MemoryStore['insertRaw']>[0];

function createChunkInput(overrides: Partial<MemoryChunkInput> = {}): MemoryChunkInput {
  return {
    memoryType: 'profile',
    tier: 2,
    scope: { level: 'global' },
    topic: 'topic-default',
    cluster: 'PERSONAL',
    content: 'chunk content',
    rawCharCount: 13,
    compressionStatus: 'failed',
    compressionRetries: 999,
    compressionError: 'should be overwritten',
    embeddingStatus: 'failed',
    accessCount: 0,
    decayScore: 1,
    related: [],
    sourceIngester: 'unit-test',
    metadata: {},
    lastAccessedAt: new Date(0).toISOString(),
    ...overrides
  };
}

describe('ContextHydrator', () => {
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

  it('hydrates graph, conventions, embeddings, and session continuity stats', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hydrator-'));
    directories.push(root);

    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'CLAUDE.md'), '# Rules\nAlways run auth regression tests.\n');
    writeFileSync(
      join(root, 'src', 'auth.ts'),
      [
        "import { sessionStore } from './session';",
        'export const authEntry = sessionStore;'
      ].join('\n')
    );
    writeFileSync(join(root, 'src', 'session.ts'), 'export const sessionStore = true;\n');

    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const store = new MemoryStore(db);
    const graphStore = new GraphStore(db);
    const graphIndexer = new IncrementalGraphIndexer({
      projectRoot: root,
      graphStore
    });
    const conventionIngester = new ConventionIngester({
      projectRoot: root
    });
    const sessionLog = new SessionLog(db);
    const embeddingCache = new EmbeddingCache({
      maxSize: 20,
      ttlMs: 60_000
    });
    const warmedTexts: string[] = [];

    const profileChunk = store.insertRaw(createChunkInput({
      memoryType: 'profile',
      tier: 1,
      scope: {
        level: 'project',
        projectId: 'repo-a'
      },
      topic: 'auth workflow',
      cluster: 'PERSONAL',
      content: 'Use the auth workflow.',
      rawCharCount: 22,
      decayScore: 0.7,
      related: [],
      sourceIngester: 'test',
      metadata: {}
    }));
    store.recordAccess(profileChunk.id);
    store.recordAccess(profileChunk.id);

    const projectChunk = store.insertRaw(createChunkInput({
      memoryType: 'project',
      tier: 2,
      scope: {
        level: 'project',
        projectId: 'repo-a'
      },
      topic: 'session store',
      cluster: 'PROJECTS',
      content: 'Session store powers auth.',
      rawCharCount: 26,
      decayScore: 0.4,
      related: [],
      sourceIngester: 'test',
      metadata: {}
    }));
    store.recordAccess(projectChunk.id);

    sessionLog.append({
      scope: {
        level: 'session',
        projectId: 'repo-a',
        sessionId: 'session-1'
      },
      actionType: 'decision',
      topic: 'auth scope',
      importance: 0.8,
      outcome: 'Keep session writes exact.'
    });

    const hydrator = new ContextHydrator({
      graphIndexer,
      conventionIngester,
      store,
      sessionLog,
      embeddingCache,
      warmEmbedding: async (text) => {
        warmedTexts.push(text);
        embeddingCache.set(text, [text.length]);
        return [text.length];
      }
    });

    const first = await hydrator.ensureHydrated({
      level: 'session',
      projectId: 'repo-a',
      sessionId: 'session-1'
    });

    expect(first.mode).toBe('cold');
    expect(first.graph.indexedFileCount).toBeGreaterThan(0);
    expect(first.conventions.fileCount).toBe(1);
    expect(first.conventions.chunkCount).toBeGreaterThan(0);
    expect(first.warmedEmbeddingCount).toBe(2);
    expect(first.recentSessionActionCount).toBe(1);
    expect(warmedTexts).toEqual(expect.arrayContaining(['auth workflow', 'session store']));

    const second = await hydrator.ensureHydrated({
      level: 'session',
      projectId: 'repo-a',
      sessionId: 'session-1'
    });

    expect(second.mode).toBe('warm');
    expect(second.graph.changed).toBe(false);
    expect(second.conventions.changed).toBe(false);
    expect(second.warmedEmbeddingCount).toBe(0);
  });
});
