import Database from 'better-sqlite3';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createTokenCounter } from '../../../../src/core/token-counter.js';
import { GraphStore } from '../../../../src/graph/graph-store.js';
import { IncrementalGraphIndexer } from '../../../../src/graph/incremental-indexer.js';
import { GraphSource } from '../../../../src/pipeline/sources/graph-source.js';
import { runMigrations } from '../../../../src/storage/migrator.js';

describe('GraphSource', () => {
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

  it('returns graph candidates from indexed project files', async () => {
    const root = mkdtempSync(join(tmpdir(), 'graph-source-'));
    directories.push(root);

    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(
      join(root, 'src', 'auth.ts'),
      [
        "import { SessionStore } from './session';",
        '',
        'export function authenticationMiddleware() {',
        '  return SessionStore;',
        '}'
      ].join('\n')
    );
    writeFileSync(join(root, 'src', 'session.ts'), 'export const SessionStore = true;\n');

    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const graphStore = new GraphStore(db);
    const graphIndexer = new IncrementalGraphIndexer({
      projectRoot: root,
      graphStore
    });

    const source = new GraphSource({
      projectRoot: root,
      projectId: 'repo-a',
      graphStore,
      graphIndexer,
      tokenCounter: createTokenCounter({
        model: 'test-model',
        charsPerToken: 4,
        safetyMargin: 0.1
      })
    });

    const projectCandidates = await source.generate({
      query: 'authentication middleware',
      queryEmbedding: [],
      scope: { level: 'project', projectId: 'repo-a' },
      tokenBudget: 400,
      taskType: 'bug_fix'
    });

    expect(projectCandidates.length).toBeGreaterThan(0);
    expect(projectCandidates.some((candidate) => candidate.provenance.sourceFile === 'src/auth.ts')).toBe(true);
    expect(projectCandidates.some((candidate) => candidate.provenance.sourceFile === 'src/session.ts')).toBe(true);
    expect(projectCandidates[0]?.sourceType).toBe('graph');

    const globalCandidates = await source.generate({
      query: 'authentication middleware',
      queryEmbedding: [],
      scope: { level: 'global' },
      tokenBudget: 400,
      taskType: 'bug_fix'
    });

    expect(globalCandidates).toEqual([]);
  });

  it('returns an empty pack when project files do not match the query', async () => {
    const root = mkdtempSync(join(tmpdir(), 'graph-source-empty-'));
    directories.push(root);

    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'auth.ts'), 'export const middleware = true;\n');

    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const graphStore = new GraphStore(db);
    const graphIndexer = new IncrementalGraphIndexer({
      projectRoot: root,
      graphStore
    });

    const source = new GraphSource({
      projectRoot: root,
      projectId: 'repo-a',
      graphStore,
      graphIndexer,
      tokenCounter: createTokenCounter({
        model: 'test-model',
        charsPerToken: 4,
        safetyMargin: 0.1
      })
    });

    const candidates = await source.generate({
      query: 'payments gateway',
      queryEmbedding: [],
      scope: { level: 'project', projectId: 'repo-a' },
      tokenBudget: 400,
      taskType: 'general'
    });

    expect(candidates).toEqual([]);
  });

  it('uses multi-hop expansion for architecture tasks and falls back to a top-of-file snippet', async () => {
    const root = mkdtempSync(join(tmpdir(), 'graph-source-architecture-'));
    directories.push(root);

    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(
      join(root, 'src', 'auth.ts'),
      [
        "import { sessionStore } from './session';",
        'export const authEntry = sessionStore;'
      ].join('\n')
    );
    writeFileSync(
      join(root, 'src', 'session.ts'),
      [
        "import { auditLogger } from './audit';",
        'export const sessionStore = auditLogger;'
      ].join('\n')
    );
    writeFileSync(join(root, 'src', 'audit.ts'), 'export const auditLogger = true;\n');

    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const graphStore = new GraphStore(db);
    const graphIndexer = new IncrementalGraphIndexer({
      projectRoot: root,
      graphStore
    });

    const source = new GraphSource({
      projectRoot: root,
      projectId: 'repo-a',
      graphStore,
      graphIndexer,
      tokenCounter: createTokenCounter({
        model: 'test-model',
        charsPerToken: 4,
        safetyMargin: 0.1
      })
    });

    const candidates = await source.generate({
      query: 'auth entry',
      queryEmbedding: [],
      scope: { level: 'project', projectId: 'repo-a' },
      tokenBudget: 400,
      taskType: 'architecture'
    });

    expect(candidates.some((candidate) => candidate.provenance.sourceFile === 'src/audit.ts')).toBe(true);
    const auditCandidate = candidates.find((candidate) => candidate.provenance.sourceFile === 'src/audit.ts');
    expect(auditCandidate?.content).toContain('Snippet:\nexport const auditLogger = true;');
  });
});
