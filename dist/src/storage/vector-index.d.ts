import type Database from 'better-sqlite3';
type SearchResult = {
    id: string;
    distance: number;
};
type VectorIndexConfig = {
    dimensions: number;
    rebuildAfterBatchSize: number;
};
export declare class VectorIndex {
    private readonly db;
    private readonly config;
    private readonly embeddings;
    private readonly rowIdById;
    private readonly idByRowId;
    private nextRowId;
    private insertsSinceRebuild;
    private vssEnabled;
    constructor(db: Database.Database, config: VectorIndexConfig);
    upsert(id: string, embedding: number[]): void;
    search(queryEmbedding: number[], topK: number): SearchResult[];
    remove(id: string): void;
    rebuild(): void;
    count(): number;
    needsRebuild(): boolean;
    private detectVssAvailability;
    private searchVss;
    private upsertVssVector;
    private removeVssVector;
    private searchFallback;
    private assertDimensions;
}
export {};
