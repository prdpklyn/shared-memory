import Database from 'better-sqlite3';
import YAML from 'yaml';
import { afterEach, describe, expect, it } from 'vitest';

import { IngesterValidationError } from '../../../src/ingesters/errors.js';
import { ProjectIngester } from '../../../src/ingesters/project-ingester.js';
import { runMigrations } from '../../../src/storage/migrator.js';
import { MemoryStore } from '../../../src/storage/memory-store.js';

type Harness = {
  db: Database.Database;
  store: MemoryStore;
  ingester: ProjectIngester;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function createHarness(): Harness {
  const db = new Database(':memory:');
  runMigrations(db);

  const store = new MemoryStore(db);
  return {
    db,
    store,
    ingester: new ProjectIngester({ store })
  };
}

function parseYamlMap(content: string): Record<string, unknown> {
  const parsed: unknown = YAML.parse(content);
  if (!isRecord(parsed)) {
    throw new Error('Expected YAML object');
  }
  return parsed;
}

describe('ProjectIngester', () => {
  const harnesses: Harness[] = [];

  afterEach(() => {
    for (const harness of harnesses) {
      harness.db.close();
    }
    harnesses.length = 0;
  });

  it('creates a new project chunk with topic = projectName', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = await harness.ingester.ingest({
      projectName: 'Helios',
      update: {
        status: 'active'
      }
    });

    expect(chunk.topic).toBe('Helios');
    expect(chunk.tier).toBe(2);
    expect(chunk.cluster).toBe('PROJECTS');
    expect(chunk.compressionStatus).toBe('pending');
    expect(parseYamlMap(chunk.content)).toMatchObject({ status: 'active' });
  });

  it('merges updates for an existing project topic', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    await harness.ingester.ingest({
      projectName: 'Atlas',
      update: {
        stack: {
          runtime: 'Node'
        }
      }
    });

    const updated = await harness.ingester.ingest({
      projectName: 'Atlas',
      update: {
        status: 'green'
      }
    });

    expect(parseYamlMap(updated.content)).toMatchObject({
      stack: {
        runtime: 'Node'
      },
      status: 'green'
    });

    const atlasChunks = harness.store
      .getByMemoryType('project')
      .filter((chunk) => chunk.topic === 'Atlas');
    expect(atlasChunks).toHaveLength(1);
  });

  it('stores multiple projects in separate chunks', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    await harness.ingester.ingest({
      projectName: 'Ares',
      update: { status: 'planning' }
    });

    await harness.ingester.ingest({
      projectName: 'Boreas',
      update: { status: 'active' }
    });

    const projects = harness.store.getByMemoryType('project');
    expect(projects).toHaveLength(2);
    expect(new Set(projects.map((chunk) => chunk.topic))).toEqual(new Set(['Ares', 'Boreas']));
  });

  it('produces YAML with abbreviated keys', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = await harness.ingester.ingest({
      projectName: 'Hermes',
      update: {
        description: 'Delivery orchestration'
      }
    });

    const parsed = parseYamlMap(chunk.content);
    expect(parsed.desc).toBe('Delivery orchestration');
    expect(parsed.description).toBeUndefined();
  });

  it('throws for non-object or empty updates', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    await expect(
      harness.ingester.ingest({
        projectName: 'Hermes',
        update: [] as unknown as Record<string, unknown>
      })
    ).rejects.toBeInstanceOf(IngesterValidationError);

    await expect(
      harness.ingester.ingest({
        projectName: 'Hermes',
        update: {}
      })
    ).rejects.toBeInstanceOf(IngesterValidationError);
  });

  it('keeps same project topic isolated across scopes', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    await harness.ingester.ingest({
      projectName: 'Atlas',
      update: { status: 'global' }
    });

    const scopedChunk = await harness.ingester.ingest({
      projectName: 'Atlas',
      update: { status: 'project-only' },
      scope: {
        level: 'project',
        projectId: 'repo-a'
      }
    });

    const globalAtlas = harness.store.getByMemoryTypeAndTopic('project', 'Atlas', {
      scope: { level: 'global' },
      visibility: 'exact'
    });
    const projectAtlas = harness.store.getByMemoryTypeAndTopic('project', 'Atlas', {
      scope: { level: 'project', projectId: 'repo-a' },
      visibility: 'exact'
    });

    expect(globalAtlas).toHaveLength(1);
    expect(projectAtlas).toHaveLength(1);
    expect(parseYamlMap(globalAtlas[0]?.content ?? '')).toMatchObject({ status: 'global' });
    expect(parseYamlMap(scopedChunk.content)).toMatchObject({ status: 'project-only' });
  });
});
