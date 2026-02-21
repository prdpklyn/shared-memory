import type { CompressionWorkerConfig, TokenCounterConfig } from './types.js';
type TierBudgetsConfig = {
    tier0MaxTokens: number;
    tier1MaxTokens: number;
};
type RebalancerConfig = {
    decayLambda: number;
    rebalanceIntervalMs: number;
};
type VectorIndexConfig = {
    dimensions: number;
    rebuildAfterBatchSize: number;
};
type EmbeddingCacheConfig = {
    maxSize: number;
    ttlMs: number;
};
type YamlConfig = {
    indent: number;
    lineWidth: number;
};
type AppConfig = {
    tokenCounter: TokenCounterConfig;
    tierBudgets: TierBudgetsConfig;
    compressionWorker: CompressionWorkerConfig;
    rebalancer: RebalancerConfig;
    vectorIndex: VectorIndexConfig;
    embeddingCache: EmbeddingCacheConfig;
    yaml: YamlConfig;
};
type DeepPartial<T> = {
    [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};
export declare const DEFAULT_CONFIG: AppConfig;
export type Config = typeof DEFAULT_CONFIG;
export type ConfigOverrides = DeepPartial<Config>;
export declare function createConfig(overrides?: ConfigOverrides): Config;
export {};
