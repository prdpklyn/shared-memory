import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { __internal, runMigrations } from '../../../src/storage/migrator.js';

type NameRow = {
  name: string;
};

type CountRow = {
  count: number;
};

describe('runMigrations', () => {
  const databases: Database.Database[] = [];
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const db of databases) {
      db.close();
    }
    databases.length = 0;

    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('creates schema tables and migration tracking metadata', () => {
    const db = new Database(':memory:');
    databases.push(db);

    runMigrations(db);

    const tables = db.prepare<[string], NameRow>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`
    );

    expect(tables.get('memory_chunks')?.name).toBe('memory_chunks');
    expect(tables.get('tier_zero_index')?.name).toBe('tier_zero_index');
    expect(tables.get('_migrations')?.name).toBe('_migrations');

    const applied = db.prepare<[], NameRow>(
      `SELECT name FROM _migrations ORDER BY name ASC`
    ).all();
    expect(applied.map((row) => row.name)).toEqual([
      '001-initial-schema.sql',
      '002-add-scope.sql',
      '003-session-actions.sql',
      '004-add-graph-schema.sql',
      '005-trace-feedback.sql',
      '006-archive-memory-chunks.sql',
      '007-add-pinned-field.sql'
    ]);

    const columns = db.prepare<[], { name: string }>(
      `PRAGMA table_info(memory_chunks)`
    ).all();
    expect(columns.map((column) => column.name)).toContain('scope_level');
    expect(columns.map((column) => column.name)).toContain('project_id');
    expect(columns.map((column) => column.name)).toContain('session_id');
    expect(columns.map((column) => column.name)).toContain('pinned');

    const sessionTables = db.prepare<[string], NameRow>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`
    );
    expect(sessionTables.get('session_actions')?.name).toBe('session_actions');
    expect(sessionTables.get('graph_nodes')?.name).toBe('graph_nodes');
    expect(sessionTables.get('graph_edges')?.name).toBe('graph_edges');
    expect(sessionTables.get('retrieval_traces')?.name).toBe('retrieval_traces');
    expect(sessionTables.get('trace_feedback')?.name).toBe('trace_feedback');
    expect(sessionTables.get('archived_chunks')?.name).toBe('archived_chunks');
  });

  it('is idempotent when run multiple times', () => {
    const db = new Database(':memory:');
    databases.push(db);

    runMigrations(db);
    runMigrations(db);

    const row = db.prepare<[], CountRow>(
      `SELECT COUNT(*) as count FROM _migrations`
    ).get();

    expect(row?.count).toBe(7);
  });

  it('splits SQL statements by semicolon and filters empties', () => {
    const sql = 'CREATE TABLE a (id INTEGER); ;  INSERT INTO a VALUES (1);';
    expect(__internal.splitSqlStatements(sql)).toEqual([
      'CREATE TABLE a (id INTEGER)',
      'INSERT INTO a VALUES (1)'
    ]);
  });

  it('recognizes only VSS module errors as skippable', () => {
    const vssStatement = 'CREATE VIRTUAL TABLE IF NOT EXISTS vss_chunks USING vss0(embedding(1536))';
    const vssError = new Error('no such module: vss0');
    const genericError = new Error('syntax error');

    expect(__internal.isVssUnsupportedError(vssStatement, vssError)).toBe(true);
    expect(__internal.isVssUnsupportedError(vssStatement, genericError)).toBe(false);
    expect(__internal.isVssUnsupportedError('CREATE TABLE t (id INTEGER)', vssError)).toBe(false);
    expect(__internal.isVssUnsupportedError(vssStatement, 'oops')).toBe(false);
  });

  it('resolves the first existing migration directory candidate', () => {
    const existing = mkdtempSync(join(tmpdir(), 'migrator-test-'));
    tempDirs.push(existing);

    const missing = join(existing, 'missing');
    const resolved = __internal.resolveMigrationDirectory([missing, existing]);

    expect(resolved).toBe(existing);
  });

  it('throws when no candidate migration directories exist', () => {
    expect(() =>
      __internal.resolveMigrationDirectory([
        join(tmpdir(), 'nope-a'),
        join(tmpdir(), 'nope-b')
      ])
    ).toThrow(/Migration directory not found/);
  });

  it('resolves source migrations relative to module directory when cwd is unrelated', () => {
    const root = mkdtempSync(join(tmpdir(), 'migrator-dist-root-'));
    tempDirs.push(root);

    const moduleDirectory = join(root, 'dist', 'src', 'storage');
    const sourceMigrationDirectory = join(root, 'src', 'storage', 'migrations');
    mkdirSync(moduleDirectory, { recursive: true });
    mkdirSync(sourceMigrationDirectory, { recursive: true });

    const candidates = __internal.defaultMigrationSearchPaths(moduleDirectory, join(tmpdir(), 'unrelated-cwd'));
    const resolved = __internal.resolveMigrationDirectory(candidates);

    expect(resolved).toBe(sourceMigrationDirectory);
  });
});
