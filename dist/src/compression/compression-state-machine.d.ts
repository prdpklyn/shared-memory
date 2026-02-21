import { type CompressionStatus, type MemoryChunk } from '../core/types.js';
export declare class InvalidTransitionError extends Error {
    readonly from: CompressionStatus;
    readonly to: CompressionStatus;
    readonly reason: string;
    constructor(from: CompressionStatus, to: CompressionStatus, reason: string);
}
export declare function transition(chunk: MemoryChunk, to: CompressionStatus): CompressionStatus;
export declare function getValidNextStates(status: CompressionStatus): CompressionStatus[];
