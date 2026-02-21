export function normalizeEmbeddingCacheKey(text) {
    return text.trim().toLowerCase().replace(/\s+/g, ' ');
}
export class EmbeddingCache {
    maxSize;
    ttlMs;
    entries = new Map();
    hits = 0;
    misses = 0;
    constructor(config) {
        this.maxSize = config.maxSize;
        this.ttlMs = config.ttlMs;
    }
    get(text) {
        const key = normalizeEmbeddingCacheKey(text);
        this.evictExpired();
        const entry = this.entries.get(key);
        if (!entry) {
            this.misses += 1;
            return null;
        }
        this.hits += 1;
        this.entries.delete(key);
        this.entries.set(key, entry);
        return [...entry.embedding];
    }
    set(text, embedding) {
        const key = normalizeEmbeddingCacheKey(text);
        this.evictExpired();
        if (this.entries.has(key)) {
            this.entries.delete(key);
        }
        const now = Date.now();
        this.entries.set(key, {
            embedding: [...embedding],
            expiresAt: now + this.ttlMs
        });
        this.evictLru();
    }
    clear() {
        this.entries.clear();
        this.hits = 0;
        this.misses = 0;
    }
    size() {
        this.evictExpired();
        return this.entries.size;
    }
    hitRate() {
        const total = this.hits + this.misses;
        const ratio = total === 0 ? 0 : this.hits / total;
        return {
            hits: this.hits,
            misses: this.misses,
            ratio
        };
    }
    evictLru() {
        while (this.entries.size > this.maxSize) {
            const oldestKey = this.entries.keys().next().value;
            if (oldestKey === undefined) {
                break;
            }
            this.entries.delete(oldestKey);
        }
    }
    evictExpired() {
        const now = Date.now();
        for (const [key, entry] of this.entries.entries()) {
            if (entry.expiresAt <= now) {
                this.entries.delete(key);
            }
        }
    }
}
//# sourceMappingURL=embedding-cache.js.map