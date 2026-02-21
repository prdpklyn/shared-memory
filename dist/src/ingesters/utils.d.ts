import type { MemoryChunk } from '../core/types.js';
export declare function isPlainRecord(value: unknown): value is Record<string, unknown>;
export declare function deepMergeRecords(base: Record<string, unknown>, overrides: Record<string, unknown>): Record<string, unknown>;
export declare function parseYamlRecord(content: string, field?: string): Record<string, unknown>;
export declare function mergeChunkContentRecords(chunks: readonly MemoryChunk[]): Record<string, unknown>;
export declare function assertNonEmptyString(value: string, field: string): string;
export declare function normalizeWhitespace(value: string): string;
export declare function assertNonEmptyRecord(value: Record<string, unknown>, field: string): Record<string, unknown>;
