type EmbeddingCacheConfig = {
  maxSize: number;
  ttlMs: number;
};

type CacheEntry = {
  embedding: number[];
  expiresAt: number;
};

export function normalizeEmbeddingCacheKey(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

export class EmbeddingCache {
  private readonly maxSize: number;
  private readonly ttlMs: number;
  private readonly entries = new Map<string, CacheEntry>();

  private hits = 0;
  private misses = 0;

  public constructor(config: EmbeddingCacheConfig) {
    this.maxSize = config.maxSize;
    this.ttlMs = config.ttlMs;
  }

  public get(text: string): number[] | null {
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

  public has(text: string): boolean {
    const key = normalizeEmbeddingCacheKey(text);
    this.evictExpired();
    return this.entries.has(key);
  }

  public set(text: string, embedding: number[]): void {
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

  public clear(): void {
    this.entries.clear();
    this.hits = 0;
    this.misses = 0;
  }

  public size(): number {
    this.evictExpired();
    return this.entries.size;
  }

  public hitRate(): { hits: number; misses: number; ratio: number } {
    const total = this.hits + this.misses;
    const ratio = total === 0 ? 0 : this.hits / total;
    return {
      hits: this.hits,
      misses: this.misses,
      ratio
    };
  }

  private evictLru(): void {
    while (this.entries.size > this.maxSize) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
    }
  }

  private evictExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.entries.entries()) {
      if (entry.expiresAt <= now) {
        this.entries.delete(key);
      }
    }
  }
}
