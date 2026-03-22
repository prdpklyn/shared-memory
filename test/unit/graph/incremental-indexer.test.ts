import Database from 'better-sqlite3';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { GraphStore } from '../../../src/graph/graph-store.js';
import { IncrementalGraphIndexer } from '../../../src/graph/incremental-indexer.js';
import { runMigrations } from '../../../src/storage/migrator.js';

describe('IncrementalGraphIndexer', () => {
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

  it('indexes a small project graph and expands neighbors', async () => {
    const root = mkdtempSync(join(tmpdir(), 'graph-indexer-'));
    directories.push(root);

    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(
      join(root, 'src', 'auth.ts'),
      [
        "import { SessionStore } from './session';",
        "import { UserModel } from './user-model';",
        '',
        'export function authenticationMiddleware() {',
        '  return SessionStore && UserModel;',
        '}'
      ].join('\n')
    );
    writeFileSync(join(root, 'src', 'session.ts'), 'export const SessionStore = true;\n');
    writeFileSync(join(root, 'src', 'user-model.ts'), 'export const UserModel = true;\n');

    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const store = new GraphStore(db);
    const indexer = new IncrementalGraphIndexer({
      projectRoot: root,
      graphStore: store
    });

    const summary = await indexer.ensureIndexed();

    expect(summary.indexedFileCount).toBe(3);
    expect(summary.edgeCount).toBe(2);
    expect(store.countNodes()).toBe(3);
    expect(store.countEdges()).toBe(2);

    const hits = store.searchFiles('authentication session', 3);
    expect(hits.map((hit) => hit.filePath)).toContain('src/auth.ts');

    const neighbors = store.expandNeighbors(['src/auth.ts'], 1, 10).map((node) => node.filePath);
    expect(neighbors).toContain('src/session.ts');
    expect(neighbors).toContain('src/user-model.ts');
  });

  it('reuses the cached graph when nothing changed and refreshes after an edit hint', async () => {
    const root = mkdtempSync(join(tmpdir(), 'graph-indexer-cache-'));
    directories.push(root);

    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'auth.ts'), 'export const auth = true;\n');

    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const store = new GraphStore(db);
    const indexer = new IncrementalGraphIndexer({
      projectRoot: root,
      graphStore: store
    });

    const first = await indexer.ensureIndexed();
    const second = await indexer.ensureIndexed();
    expect(second.changed).toBe(false);
    expect(second.lastIndexedAt).toBe(first.lastIndexedAt);

    writeFileSync(join(root, 'src', 'auth.ts'), "import './session';\nexport const auth = true;\n");
    writeFileSync(join(root, 'src', 'session.ts'), 'export const session = true;\n');
    indexer.markDirty([join(root, 'src', 'auth.ts')]);

    const third = await indexer.ensureIndexed();
    expect(third.changed).toBe(true);
    expect(store.countNodes()).toBe(2);
    expect(store.countEdges()).toBe(1);
  });

  it('ignores unsupported and oversized files and can rebuild an empty project', async () => {
    const emptyRoot = mkdtempSync(join(tmpdir(), 'graph-indexer-empty-'));
    directories.push(emptyRoot);

    const emptyDb = new Database(':memory:');
    databases.push(emptyDb);
    runMigrations(emptyDb);

    const emptyStore = new GraphStore(emptyDb);
    const emptyIndexer = new IncrementalGraphIndexer({
      projectRoot: emptyRoot,
      graphStore: emptyStore
    });

    const emptySummary = await emptyIndexer.ensureIndexed();
    expect(emptySummary.indexedFileCount).toBe(0);
    expect(emptySummary.edgeCount).toBe(0);

    const filteredRoot = mkdtempSync(join(tmpdir(), 'graph-indexer-filtered-'));
    directories.push(filteredRoot);

    mkdirSync(join(filteredRoot, 'src'), { recursive: true });
    mkdirSync(join(filteredRoot, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(filteredRoot, 'README.md'), '# ignored\n');
    writeFileSync(join(filteredRoot, 'node_modules', 'pkg', 'index.ts'), 'export const ignored = true;\n');
    writeFileSync(join(filteredRoot, 'src', 'small.ts'), 'export const small = true;\n');
    writeFileSync(join(filteredRoot, 'src', 'large.ts'), 'x'.repeat(4096));

    const filteredDb = new Database(':memory:');
    databases.push(filteredDb);
    runMigrations(filteredDb);

    const filteredStore = new GraphStore(filteredDb);
    const filteredIndexer = new IncrementalGraphIndexer({
      projectRoot: filteredRoot,
      graphStore: filteredStore,
      maxFileBytes: 256
    });

    await filteredIndexer.ensureIndexed();
    expect(filteredStore.countNodes()).toBe(1);
    expect(filteredStore.getFileNodeByPath('src/small.ts')).not.toBeNull();
    expect(filteredStore.getFileNodeByPath('src/large.ts')).toBeNull();
  });

  it('resolves Python and Rust imports into graph edges', async () => {
    const root = mkdtempSync(join(tmpdir(), 'graph-indexer-polyglot-'));
    directories.push(root);

    mkdirSync(join(root, 'app'), { recursive: true });
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'app', 'auth.py'), 'from app.session import SessionStore\n');
    writeFileSync(join(root, 'app', 'session.py'), 'class SessionStore:\n    pass\n');
    writeFileSync(join(root, 'src', 'auth.rs'), 'use crate::session::SessionStore;\n');
    writeFileSync(join(root, 'src', 'session.rs'), 'pub struct SessionStore;\n');

    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const store = new GraphStore(db);
    const indexer = new IncrementalGraphIndexer({
      projectRoot: root,
      graphStore: store
    });

    const summary = await indexer.ensureIndexed();
    expect(summary.edgeCount).toBe(2);
    expect(store.listConnectedFilePaths('app/auth.py')).toContain('app/session.py');
    expect(store.listConnectedFilePaths('src/auth.rs')).toContain('src/session.rs');
  });
});
