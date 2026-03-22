import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DuplicateChunkError,
  IngesterValidationError
} from '../../../src/ingesters/errors.js';
import { KnowledgeBaseIngester } from '../../../src/ingesters/knowledge-base-ingester.js';
import { runMigrations } from '../../../src/storage/migrator.js';
import { MemoryStore } from '../../../src/storage/memory-store.js';

type Harness = {
  db: Database.Database;
  store: MemoryStore;
  ingester: KnowledgeBaseIngester;
};

function createHarness(): Harness {
  const db = new Database(':memory:');
  runMigrations(db);

  const store = new MemoryStore(db);
  return {
    db,
    store,
    ingester: new KnowledgeBaseIngester({ store })
  };
}

describe('KnowledgeBaseIngester', () => {
  const harnesses: Harness[] = [];

  afterEach(() => {
    for (const harness of harnesses) {
      harness.db.close();
    }
    harnesses.length = 0;
  });

  it('creates one chunk for single-section markdown', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunks = await harness.ingester.ingest({
      content: '# Architecture Overview\nCore architecture notes.',
      source: 'kb://architecture'
    });

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.cluster).toBe('ARCHITECTURE');
    expect(chunks[0]?.compressionStatus).toBe('pending');
    expect(chunks[0]?.sourceIngester).toBe('knowledge-base');
  });

  it('creates multiple chunks for markdown sections in different clusters', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunks = await harness.ingester.ingest({
      content: [
        '# Architecture Overview',
        'System topology details.',
        '',
        '# API Reference',
        'Endpoint documentation.'
      ].join('\n')
    });

    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(new Set(chunks.map((chunk) => chunk.cluster))).toEqual(
      new Set(['ARCHITECTURE', 'TOOLS'])
    );
  });

  it('throws DuplicateChunkError when topic already exists', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    await harness.ingester.ingest({
      content: '# Architecture Overview\nFirst version.'
    });

    await expect(
      harness.ingester.ingest({
        content: '# Architecture Overview\nSecond version.'
      })
    ).rejects.toBeInstanceOf(DuplicateChunkError);
  });

  it('converts detected tables into TOON within formatted output', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunks = await harness.ingester.ingest({
      content: [
        '# API Reference',
        '| Name | Role |',
        '| ---- | ---- |',
        '| Alice | Architect |',
        '| Bob | Engineer |'
      ].join('\n')
    });

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.content).toContain('[Name, Role]');
    expect(chunks[0]?.content).toContain('Alice | Architect');
  });

  it('throws validation error for empty content', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    await expect(
      harness.ingester.ingest({
        content: '   '
      })
    ).rejects.toBeInstanceOf(IngesterValidationError);
  });

  it('preserves related adjacency between detected section relationships', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunks = await harness.ingester.ingest({
      content: [
        '# Architecture Overview',
        'Top-level architecture notes.',
        '',
        '## API Reference',
        'Service endpoint details.'
      ].join('\n')
    });

    expect(chunks).toHaveLength(2);

    const architecture = chunks.find((chunk) => chunk.cluster === 'ARCHITECTURE');
    const tools = chunks.find((chunk) => chunk.cluster === 'TOOLS');

    expect(architecture).toBeDefined();
    expect(tools).toBeDefined();
    expect(architecture?.related).toContain(tools?.topic);
    expect(tools?.related).toContain(architecture?.topic);
  });

  it('sets sourceIngester to knowledge-base for all outputs', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunks = await harness.ingester.ingest({
      content: [
        '# Architecture Overview',
        'Top-level architecture notes.',
        '',
        '# API Reference',
        'Service endpoint details.'
      ].join('\n')
    });

    expect(chunks.every((chunk) => chunk.sourceIngester === 'knowledge-base')).toBe(true);
  });

  it('validates maxChunkChars when provided', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    await expect(
      harness.ingester.ingest({
        content: '# Topic\nBody',
        maxChunkChars: 0
      })
    ).rejects.toBeInstanceOf(IngesterValidationError);
  });

  it('allows duplicate topics across different scopes', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    await harness.ingester.ingest({
      content: '# Architecture Overview\nGlobal version.'
    });

    const scopedChunks = await harness.ingester.ingest({
      content: '# Architecture Overview\nProject version.',
      scope: {
        level: 'project',
        projectId: 'repo-a'
      }
    });

    expect(scopedChunks).toHaveLength(1);

    const globalChunks = harness.store.getByMemoryType('knowledge', {
      scope: { level: 'global' },
      visibility: 'exact'
    });
    const projectChunks = harness.store.getByMemoryType('knowledge', {
      scope: { level: 'project', projectId: 'repo-a' },
      visibility: 'exact'
    });

    expect(globalChunks).toHaveLength(1);
    expect(projectChunks).toHaveLength(1);
  });
});
