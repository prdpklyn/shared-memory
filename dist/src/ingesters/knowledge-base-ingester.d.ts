import type { MemoryChunk, MemoryFormatterFns, MemoryIngester, SemanticCluster } from '../core/types.js';
import { type MarkdownSection } from '../parser/markdown-parser.js';
import { detectTables } from '../parser/table-detector.js';
import { MemoryStore } from '../storage/memory-store.js';
export type KnowledgeBaseInput = {
    content: string;
    source?: string;
    maxChunkChars?: number;
};
type FormatterDependency = Pick<MemoryFormatterFns, 'formatForStorage'>;
type KnowledgeDependencies = {
    parseMarkdownSections: (markdown: string) => MarkdownSection[];
    clusterSections: (sections: MarkdownSection[]) => Map<SemanticCluster, MarkdownSection[]>;
    classifySection: (section: MarkdownSection) => SemanticCluster;
    detectTables: (content: string) => ReturnType<typeof detectTables>;
    tableToTOON: (table: ReturnType<typeof detectTables>[number]) => string;
};
export type KnowledgeBaseIngesterOptions = {
    store: MemoryStore;
    formatter?: FormatterDependency;
    dependencies?: Partial<KnowledgeDependencies>;
};
export declare class KnowledgeBaseIngester implements MemoryIngester<KnowledgeBaseInput, MemoryChunk[]> {
    readonly memoryType = "knowledge";
    readonly updateSemantics = "immutable";
    private readonly store;
    private readonly formatter;
    private readonly dependencies;
    constructor(options: KnowledgeBaseIngesterOptions);
    ingest(input: KnowledgeBaseInput): Promise<MemoryChunk[]>;
}
export {};
