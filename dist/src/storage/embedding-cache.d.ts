type EmbeddingCacheConfig = {
    maxSize: number;
    ttlMs: number;
};
export declare function normalizeEmbeddingCacheKey(text: string): string;
export declare class EmbeddingCache {
    private readonly maxSize;
    private readonly ttlMs;
    private readonly entries;
    private hits;
    private misses;
    constructor(config: EmbeddingCacheConfig);
    get(text: string): number[] | null;
    set(text: string, embedding: number[]): void;
    clear(): void;
    size(): number;
    hitRate(): {
        hits: number;
        misses: number;
        ratio: number;
    };
    private evictLru;
    private evictExpired;
}
export {};
