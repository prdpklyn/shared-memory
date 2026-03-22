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
  assertNonEmptyRecord,
  assertNonEmptyString,
  deepMergeRecords,
  isPlainRecord,
  mergeChunkContentRecords,
  normalizeIngesterScope
} from './utils.js';
import { buildPendingChunkInput, replaceChunks } from './write-helpers.js';

export type ProjectInput = {
  projectName: string;
  update: Record<string, unknown>;
  scope?: MemoryScope;
};

type FormatterDependency = Pick<MemoryFormatterFns, 'formatForStorage'>;

export type ProjectIngesterOptions = {
  store: MemoryStore;
  formatter?: FormatterDependency;
};

const PROJECT_SOURCE_INGESTER = 'project';

function normalizeUpdate(update: Record<string, unknown>): Record<string, unknown> {
  if (!isPlainRecord(update)) {
    throw new IngesterValidationError('update must be a plain object.', 'update');
  }

  return assertNonEmptyRecord(update, 'update');
}

export class ProjectIngester implements MemoryIngester<ProjectInput, MemoryChunk> {
  public readonly memoryType = 'project';
  public readonly updateSemantics = 'append';

  private readonly store: MemoryStore;
  private readonly formatter: FormatterDependency;

  public constructor(options: ProjectIngesterOptions) {
    this.store = options.store;
    this.formatter = options.formatter ?? { formatForStorage };
  }

  public async ingest(input: ProjectInput): Promise<MemoryChunk> {
    const topic = assertNonEmptyString(input.projectName, 'projectName');
    const update = normalizeUpdate(input.update);
    const scope = normalizeIngesterScope(input.scope);

    const existingForTopic = this.store.getByMemoryTypeAndTopic(this.memoryType, topic, {
      scope,
      visibility: 'exact'
    });

    const priorState = mergeChunkContentRecords(existingForTopic);
    const merged = deepMergeRecords(priorState, update);
    const content = this.formatter.formatForStorage(merged);

    replaceChunks(this.store, existingForTopic);

    const inserted = this.store.insertRaw(buildPendingChunkInput({
      memoryType: this.memoryType,
      tier: 2,
      scope,
      topic,
      cluster: 'PROJECTS',
      content,
      sourceIngester: PROJECT_SOURCE_INGESTER,
      metadata: {
        projectName: topic,
        updatedFields: Object.keys(update)
      },
      related: []
    }));

    return inserted;
  }
}
