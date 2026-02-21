import type { MemoryChunk, MemoryFormatterFns, MemoryIngester } from '../core/types.js';
import { MemoryStore } from '../storage/memory-store.js';
export type ProfileInput = {
    field: string;
    value: string;
} | {
    fields: Record<string, string>;
};
type FormatterDependency = Pick<MemoryFormatterFns, 'formatForStorage'>;
export type ProfileIngesterOptions = {
    store: MemoryStore;
    formatter?: FormatterDependency;
    defaultTopic?: string;
};
export declare class ProfileIngester implements MemoryIngester<ProfileInput, MemoryChunk> {
    readonly memoryType = "profile";
    readonly updateSemantics = "merge";
    private readonly store;
    private readonly formatter;
    private readonly defaultTopic;
    constructor(options: ProfileIngesterOptions);
    ingest(input: ProfileInput): Promise<MemoryChunk>;
}
export {};
