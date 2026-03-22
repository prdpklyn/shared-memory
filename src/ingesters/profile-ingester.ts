import {
  formatForStorage
} from '../formatter/memory-formatter.js';
import type {
  MemoryChunk,
  MemoryFormatterFns,
  MemoryIngester,
  MemoryScope
} from '../core/types.js';
import { MemoryStore } from '../storage/memory-store.js';
import { IngesterValidationError } from './errors.js';
import {
  assertNonEmptyString,
  deepMergeRecords,
  mergeChunkContentRecords,
  normalizeIngesterScope
} from './utils.js';
import { buildPendingChunkInput, replaceChunks } from './write-helpers.js';

export type ProfileInput =
  | { field: string; value: string; scope?: MemoryScope }
  | { fields: Record<string, string>; scope?: MemoryScope };

type FormatterDependency = Pick<MemoryFormatterFns, 'formatForStorage'>;

export type ProfileIngesterOptions = {
  store: MemoryStore;
  formatter?: FormatterDependency;
  defaultTopic?: string;
};

const DEFAULT_PROFILE_TOPIC = 'profile';
const PROFILE_SOURCE_INGESTER = 'profile';

function normalizeInputFields(input: ProfileInput): Record<string, string> {
  const normalized: Record<string, string> = {};

  if ('field' in input) {
    const key = assertNonEmptyString(input.field, 'field');
    const value = assertNonEmptyString(input.value, 'value');
    normalized[key] = value;
    return normalized;
  }

  for (const [rawKey, rawValue] of Object.entries(input.fields)) {
    const key = assertNonEmptyString(rawKey, 'fields key');
    const value = assertNonEmptyString(rawValue, `fields.${key}`);
    normalized[key] = value;
  }

  if (Object.keys(normalized).length === 0) {
    throw new IngesterValidationError('Profile input must include at least one field.', 'fields');
  }

  return normalized;
}

export class ProfileIngester implements MemoryIngester<ProfileInput, MemoryChunk> {
  public readonly memoryType = 'profile';
  public readonly updateSemantics = 'merge';

  private readonly store: MemoryStore;
  private readonly formatter: FormatterDependency;
  private readonly defaultTopic: string;

  public constructor(options: ProfileIngesterOptions) {
    this.store = options.store;
    this.formatter = options.formatter ?? { formatForStorage };
    this.defaultTopic = options.defaultTopic ?? DEFAULT_PROFILE_TOPIC;
  }

  public async ingest(input: ProfileInput): Promise<MemoryChunk> {
    const nextFields = normalizeInputFields(input);
    const scope = normalizeIngesterScope(input.scope);
    const existing = this.store.getByMemoryType(this.memoryType, {
      scope,
      visibility: 'exact'
    });
    const existingFields = mergeChunkContentRecords(existing);
    const merged = deepMergeRecords(existingFields, nextFields);
    const content = this.formatter.formatForStorage(merged);

    replaceChunks(this.store, existing);

    const topic = existing[0]?.topic ?? this.defaultTopic;

    const inserted = this.store.insertRaw(buildPendingChunkInput({
      memoryType: this.memoryType,
      tier: 1,
      scope,
      topic,
      cluster: 'PERSONAL',
      content,
      sourceIngester: PROFILE_SOURCE_INGESTER,
      metadata: {
        mergedFields: Object.keys(nextFields).length
      },
      related: []
    }));

    return inserted;
  }
}
