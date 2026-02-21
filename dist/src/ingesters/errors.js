export class IngesterValidationError extends Error {
    field;
    constructor(message, field, options) {
        super(message, options);
        this.name = 'IngesterValidationError';
        this.field = field;
    }
}
export class DuplicateChunkError extends Error {
    memoryType;
    topic;
    constructor(topic, memoryType, options) {
        super(`Duplicate ${memoryType} chunk topic: "${topic}"`, options);
        this.name = 'DuplicateChunkError';
        this.memoryType = memoryType;
        this.topic = topic;
    }
}
//# sourceMappingURL=errors.js.map