import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { VectorIndex } from '../../../src/storage/vector-index.js';

describe('VectorIndex', () => {
  const databases: Database.Database[] = [];

  afterEach(() => {
    for (const db of databases) {
      db.close();
    }
    databases.length = 0;
  });

  it('returns nearest vector first when searching', () => {
    const db = new Database(':memory:');
    databases.push(db);

    const index = new VectorIndex(db, { dimensions: 3, rebuildAfterBatchSize: 5 });
    index.upsert('a', [1, 0, 0]);
    index.upsert('b', [0, 1, 0]);
    index.upsert('c', [0.9, 0.1, 0]);

    const results = index.search([1, 0, 0], 2);
    expect(results[0]?.id).toBe('a');
    expect(results[1]?.id).toBe('c');
  });

  it('returns empty result when topK is not positive', () => {
    const db = new Database(':memory:');
    databases.push(db);

    const index = new VectorIndex(db, { dimensions: 3, rebuildAfterBatchSize: 5 });
    index.upsert('a', [1, 0, 0]);
    expect(index.search([1, 0, 0], 0)).toEqual([]);
  });

  it('returns a defensive copy of a stored embedding', () => {
    const db = new Database(':memory:');
    databases.push(db);

    const index = new VectorIndex(db, { dimensions: 3, rebuildAfterBatchSize: 5 });
    index.upsert('a', [1, 0, 0]);

    const embedding = index.getEmbedding('a');
    expect(embedding).toEqual([1, 0, 0]);

    embedding?.splice(0, embedding.length, 0, 1, 0);
    expect(index.getEmbedding('a')).toEqual([1, 0, 0]);
    expect(index.getEmbedding('missing')).toBeNull();
  });

  it('throws on embedding dimension mismatch', () => {
    const db = new Database(':memory:');
    databases.push(db);

    const index = new VectorIndex(db, { dimensions: 3, rebuildAfterBatchSize: 5 });
    expect(() => index.upsert('bad', [1, 0])).toThrow(/Embedding dimension mismatch/);
  });

  it('throws on non-finite embedding values', () => {
    const db = new Database(':memory:');
    databases.push(db);

    const index = new VectorIndex(db, { dimensions: 3, rebuildAfterBatchSize: 5 });
    expect(() => index.upsert('bad', [1, Number.NaN, 0])).toThrow(/non-finite/);
    expect(() => index.search([1, Number.POSITIVE_INFINITY, 0], 1)).toThrow(/non-finite/);
  });

  it('resets rebuild tracking and keeps search functional after rebuild', () => {
    const db = new Database(':memory:');
    databases.push(db);

    const index = new VectorIndex(db, { dimensions: 3, rebuildAfterBatchSize: 2 });
    index.upsert('a', [1, 0, 0]);
    index.upsert('b', [0, 1, 0]);
    index.upsert('c', [0, 0, 1]);

    expect(index.needsRebuild()).toBe(true);

    index.rebuild();

    expect(index.needsRebuild()).toBe(false);
    expect(index.count()).toBe(3);
    expect(index.search([0, 0, 1], 1)[0]?.id).toBe('c');
  });

  it('returns empty results when searching an empty index', () => {
    const db = new Database(':memory:');
    databases.push(db);

    const index = new VectorIndex(db, { dimensions: 3, rebuildAfterBatchSize: 1 });
    expect(index.search([1, 0, 0], 3)).toEqual([]);
  });

  it('removes vectors from the index', () => {
    const db = new Database(':memory:');
    databases.push(db);

    const index = new VectorIndex(db, { dimensions: 3, rebuildAfterBatchSize: 5 });
    index.upsert('a', [1, 0, 0]);
    index.remove('a');

    expect(index.count()).toBe(0);
    expect(index.search([1, 0, 0], 5)).toEqual([]);
  });

  it('ignores remove for unknown IDs', () => {
    const db = new Database(':memory:');
    databases.push(db);

    const index = new VectorIndex(db, { dimensions: 3, rebuildAfterBatchSize: 5 });
    expect(() => index.remove('missing')).not.toThrow();
  });
});
