import { formatForStorage } from '../formatter/memory-formatter.js';
import { IngesterValidationError } from './errors.js';
import { assertNonEmptyRecord, assertNonEmptyString, deepMergeRecords, isPlainRecord, mergeChunkContentRecords } from './utils.js';
import { buildPendingChunkInput, replaceChunks } from './write-helpers.js';
const PROJECT_SOURCE_INGESTER = 'project';
function normalizeUpdate(update) {
    if (!isPlainRecord(update)) {
        throw new IngesterValidationError('update must be a plain object.', 'update');
    }
    return assertNonEmptyRecord(update, 'update');
}
export class ProjectIngester {
    memoryType = 'project';
    updateSemantics = 'append';
    store;
    formatter;
    constructor(options) {
        this.store = options.store;
        this.formatter = options.formatter ?? { formatForStorage };
    }
    async ingest(input) {
        const topic = assertNonEmptyString(input.projectName, 'projectName');
        const update = normalizeUpdate(input.update);
        const existingForTopic = this.store.getByMemoryTypeAndTopic(this.memoryType, topic);
        const priorState = mergeChunkContentRecords(existingForTopic);
        const merged = deepMergeRecords(priorState, update);
        const content = this.formatter.formatForStorage(merged);
        replaceChunks(this.store, existingForTopic);
        const inserted = this.store.insertRaw(buildPendingChunkInput({
            memoryType: this.memoryType,
            tier: 2,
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
//# sourceMappingURL=project-ingester.js.map