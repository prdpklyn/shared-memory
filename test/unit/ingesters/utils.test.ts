import { describe, expect, it } from 'vitest';

import type { MemoryChunk } from '../../../src/core/types.js';
import { IngesterValidationError } from '../../../src/ingesters/errors.js';
import {
  assertNonEmptyRecord,
  assertNonEmptyString,
  deepMergeRecords,
  mergeChunkContentRecords,
  normalizeIngesterScope,
  normalizeWhitespace,
  parseYamlRecord
} from '../../../src/ingesters/utils.js';

function createChunk(id: string, content: string): MemoryChunk {
  const now = new Date().toISOString();
  return {
    id,
    memoryType: 'profile',
    tier: 1,
    pinned: false,
    scope: { level: 'global' },
    topic: `topic-${id}`,
    cluster: 'PERSONAL',
    content,
    rawCharCount: content.length,
    compressedContent: null,
    compressedCharCount: null,
    compressionStatus: 'pending',
    compressionRetries: 0,
    compressionError: null,
    compressedAt: null,
    embeddingStatus: 'pending',
    accessCount: 0,
    decayScore: 1,
    related: [],
    sourceIngester: 'test',
    metadata: {},
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: null
  };
}

describe('ingester utils', () => {
  it('deepMergeRecords recursively merges objects and clones arrays', () => {
    const base = {
      nested: { a: 1, b: 2 },
      list: ['x', 'y'],
      unchanged: 'value'
    };
    const overrides = {
      nested: { b: 3, c: 4 },
      list: ['z'],
      add: true
    };

    const merged = deepMergeRecords(base, overrides);
    expect(merged).toEqual({
      nested: { a: 1, b: 3, c: 4 },
      list: ['z'],
      unchanged: 'value',
      add: true
    });
  });

  it('parseYamlRecord validates YAML parsing and object shape', () => {
    expect(parseYamlRecord('key: value')).toEqual({ key: 'value' });

    expect(() => parseYamlRecord('key: [', 'fieldX')).toThrow(IngesterValidationError);
    expect(() => parseYamlRecord('- item', 'fieldY')).toThrow(IngesterValidationError);
  });

  it('mergeChunkContentRecords combines chunk YAML payloads', () => {
    const merged = mergeChunkContentRecords([
      createChunk('a', 'role: Engineer\nlocation: NYC'),
      createChunk('b', 'location: Chicago\nteam: Platform')
    ]);

    expect(merged).toEqual({
      role: 'Engineer',
      location: 'Chicago',
      team: 'Platform'
    });
  });

  it('validates non-empty strings and records', () => {
    expect(assertNonEmptyString('  value  ', 'field')).toBe('value');
    expect(() => assertNonEmptyString('   ', 'field')).toThrow(IngesterValidationError);

    expect(assertNonEmptyRecord({ key: 1 }, 'fields')).toEqual({ key: 1 });
    expect(() => assertNonEmptyRecord({}, 'fields')).toThrow(IngesterValidationError);
  });

  it('normalizes whitespace sequences', () => {
    expect(normalizeWhitespace('  a   b \n c  ')).toBe('a b c');
  });

  it('wraps invalid scope errors as ingester validation errors', () => {
    expect(() =>
      normalizeIngesterScope({
        level: 'project',
        projectId: '   '
      })
    ).toThrow(IngesterValidationError);
  });
});
