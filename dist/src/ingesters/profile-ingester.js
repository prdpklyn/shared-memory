import { formatForStorage } from '../formatter/memory-formatter.js';
import { IngesterValidationError } from './errors.js';
import { assertNonEmptyString, deepMergeRecords, mergeChunkContentRecords } from './utils.js';
import { buildPendingChunkInput, replaceChunks } from './write-helpers.js';
const DEFAULT_PROFILE_TOPIC = 'profile';
const PROFILE_SOURCE_INGESTER = 'profile';
function normalizeInputFields(input) {
    const normalized = {};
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
export class ProfileIngester {
    memoryType = 'profile';
    updateSemantics = 'merge';
    store;
    formatter;
    defaultTopic;
    constructor(options) {
        this.store = options.store;
        this.formatter = options.formatter ?? { formatForStorage };
        this.defaultTopic = options.defaultTopic ?? DEFAULT_PROFILE_TOPIC;
    }
    async ingest(input) {
        const nextFields = normalizeInputFields(input);
        const existing = this.store.getByMemoryType(this.memoryType);
        const existingFields = mergeChunkContentRecords(existing);
        const merged = deepMergeRecords(existingFields, nextFields);
        const content = this.formatter.formatForStorage(merged);
        replaceChunks(this.store, existing);
        const topic = existing[0]?.topic ?? this.defaultTopic;
        const inserted = this.store.insertRaw(buildPendingChunkInput({
            memoryType: this.memoryType,
            tier: 1,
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
//# sourceMappingURL=profile-ingester.js.map