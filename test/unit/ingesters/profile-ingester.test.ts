import Database from 'better-sqlite3';
import YAML from 'yaml';
import { afterEach, describe, expect, it } from 'vitest';

import { IngesterValidationError } from '../../../src/ingesters/errors.js';
import { ProfileIngester } from '../../../src/ingesters/profile-ingester.js';
import { runMigrations } from '../../../src/storage/migrator.js';
import { MemoryStore } from '../../../src/storage/memory-store.js';

type Harness = {
  db: Database.Database;
  store: MemoryStore;
  ingester: ProfileIngester;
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
    ingester: new ProfileIngester({ store })
  };
}

function parseYamlMap(content: string): Record<string, unknown> {
  const parsed: unknown = YAML.parse(content);
  if (!isRecord(parsed)) {
    throw new Error('Expected YAML object');
  }
  return parsed;
}

describe('ProfileIngester', () => {
  const harnesses: Harness[] = [];

  afterEach(() => {
    for (const harness of harnesses) {
      harness.db.close();
    }
    harnesses.length = 0;
  });

  it('creates a new profile chunk when no existing profile exists', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = await harness.ingester.ingest({
      fields: {
        role: 'Engineer',
        location: 'Chicago'
      }
    });

    expect(chunk.memoryType).toBe('profile');
    expect(chunk.tier).toBe(1);
    expect(chunk.cluster).toBe('PERSONAL');
    expect(chunk.compressionStatus).toBe('pending');

    const parsed = parseYamlMap(chunk.content);
    expect(parsed).toMatchObject({
      role: 'Engineer',
      location: 'Chicago'
    });
  });

  it('overwrites conflicting fields during merge semantics', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    await harness.ingester.ingest({
      fields: {
        role: 'Engineer'
      }
    });

    await harness.ingester.ingest({
      fields: {
        role: 'Architect'
      }
    });

    const profileChunks = harness.store.getByMemoryType('profile');
    expect(profileChunks).toHaveLength(1);
    expect(parseYamlMap(profileChunks[0]?.content ?? '')).toMatchObject({
      role: 'Architect'
    });
  });

  it('preserves prior fields while adding new fields', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    await harness.ingester.ingest({
      fields: {
        role: 'Eng'
      }
    });

    const updated = await harness.ingester.ingest({
      fields: {
        location: 'Chicago'
      }
    });

    const parsed = parseYamlMap(updated.content);
    expect(parsed).toMatchObject({
      role: 'Eng',
      location: 'Chicago'
    });
  });

  it('throws validation error for empty input', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    await expect(
      harness.ingester.ingest({
        fields: {}
      })
    ).rejects.toBeInstanceOf(IngesterValidationError);
  });

  it('abbreviates keys but preserves natural-language values', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = await harness.ingester.ingest({
      field: 'description',
      value: 'Salesforce Technical Architect'
    });

    const parsed = parseYamlMap(chunk.content);
    expect(parsed.desc).toBe('Salesforce Technical Architect');
    expect(parsed.description).toBeUndefined();
    expect(chunk.compressionStatus).toBe('pending');
  });

  it('isolates profile merges by exact scope', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    await harness.ingester.ingest({
      fields: {
        role: 'Global Engineer'
      }
    });

    const projectScoped = await harness.ingester.ingest({
      fields: {
        role: 'Repo Engineer'
      },
      scope: {
        level: 'project',
        projectId: 'repo-a'
      }
    });

    const globalProfiles = harness.store.getByMemoryType('profile', {
      scope: { level: 'global' },
      visibility: 'exact'
    });
    const projectProfiles = harness.store.getByMemoryType('profile', {
      scope: { level: 'project', projectId: 'repo-a' },
      visibility: 'exact'
    });

    expect(globalProfiles).toHaveLength(1);
    expect(projectProfiles).toHaveLength(1);
    expect(parseYamlMap(globalProfiles[0]?.content ?? '')).toMatchObject({ role: 'Global Engineer' });
    expect(parseYamlMap(projectScoped.content)).toMatchObject({ role: 'Repo Engineer' });
  });
});
