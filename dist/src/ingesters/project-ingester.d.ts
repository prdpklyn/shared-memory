import type { MemoryChunk, MemoryFormatterFns, MemoryIngester } from '../core/types.js';
import { MemoryStore } from '../storage/memory-store.js';
export type ProjectInput = {
    projectName: string;
    update: Record<string, unknown>;
};
type FormatterDependency = Pick<MemoryFormatterFns, 'formatForStorage'>;
export type ProjectIngesterOptions = {
    store: MemoryStore;
    formatter?: FormatterDependency;
};
export declare class ProjectIngester implements MemoryIngester<ProjectInput, MemoryChunk> {
    readonly memoryType = "project";
    readonly updateSemantics = "append";
    private readonly store;
    private readonly formatter;
    constructor(options: ProjectIngesterOptions);
    ingest(input: ProjectInput): Promise<MemoryChunk>;
}
export {};
