import type { MemoryType } from '../core/types.js';
export declare class IngesterValidationError extends Error {
    readonly field?: string;
    constructor(message: string, field?: string, options?: ErrorOptions);
}
export declare class DuplicateChunkError extends Error {
    readonly memoryType: MemoryType;
    readonly topic: string;
    constructor(topic: string, memoryType: MemoryType, options?: ErrorOptions);
}
