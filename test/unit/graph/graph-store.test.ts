import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { GraphStore } from '../../../src/graph/graph-store.js';
import { runMigrations } from '../../../src/storage/migrator.js';

describe('GraphStore', () => {
  const databases: Database.Database[] = [];

  afterEach(() => {
    for (const db of databases) {
      db.close();
    }
    databases.length = 0;
  });

  it('replaces nodes and edges, supports search, and lists connected files', () => {
    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const store = new GraphStore(db);
    store.replaceFileGraph(
      [
        {
          id: 'file:src/auth.ts',
          nodeType: 'file',
          name: 'auth.ts',
          filePath: 'src/auth.ts',
          language: 'typescript',
          symbols: ['authenticationMiddleware'],
          contentHash: 'a',
          searchText: 'auth authenticationMiddleware session',
          graphRank: 0.7,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z'
        },
        {
          id: 'file:src/session.ts',
          nodeType: 'file',
          name: 'session.ts',
          filePath: 'src/session.ts',
          language: 'typescript',
          symbols: ['SessionStore'],
          contentHash: 'b',
          searchText: 'session SessionStore',
          graphRank: 1,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z'
        }
      ],
      [
        {
          id: 'edge:1',
          sourceId: 'file:src/auth.ts',
          targetId: 'file:src/session.ts',
          edgeType: 'imports',
          weight: 1,
          createdAt: '2026-01-01T00:00:00.000Z'
        }
      ]
    );

    expect(store.countNodes()).toBe(2);
    expect(store.countEdges()).toBe(1);
    expect(store.searchFiles('authentication', 5).map((node) => node.filePath)).toContain('src/auth.ts');
    expect(store.expandNeighbors(['src/auth.ts'], 1, 5).map((node) => node.filePath)).toEqual(['src/session.ts']);
    expect(store.listConnectedFilePaths('src/auth.ts')).toEqual(['src/session.ts']);
    expect(store.listConnectedFilePaths('missing.ts')).toEqual([]);
  });

  it('returns empty results when the graph is empty or limits are invalid', () => {
    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const store = new GraphStore(db);
    expect(store.searchFiles('anything', 5)).toEqual([]);
    expect(store.expandNeighbors([], 1, 5)).toEqual([]);
    expect(store.expandNeighbors(['src/auth.ts'], 0, 5)).toEqual([]);
    expect(store.expandNeighbors(['src/auth.ts'], 1, 0)).toEqual([]);
  });
});
