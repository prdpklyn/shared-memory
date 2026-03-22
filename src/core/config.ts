import type { CompressionWorkerConfig, RetrievalScorerWeights, TokenCounterConfig } from './types.js';
import { YAML_DEFAULT_CONFIG } from '../formatter/memory-formatter.js';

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

type RetrievalConfig = {
  scorerWeights: RetrievalScorerWeights;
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
  retrieval: RetrievalConfig;
  yaml: YamlConfig;
};

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepMerge<T extends Record<string, unknown>>(base: T, overrides: DeepPartial<T>): T {
  const merged = { ...base };

  for (const key of Object.keys(overrides) as Array<keyof T>) {
    const overrideValue = overrides[key];
    if (overrideValue === undefined) {
      continue;
    }

    const baseValue = base[key];
    if (isPlainRecord(baseValue) && isPlainRecord(overrideValue)) {
      merged[key] = deepMerge(
        baseValue as Record<string, unknown>,
        overrideValue as DeepPartial<Record<string, unknown>>
      ) as T[keyof T];
      continue;
    }

    merged[key] = overrideValue as T[keyof T];
  }

  return merged;
}

export const DEFAULT_CONFIG: AppConfig = {
  tokenCounter: {
    model: 'claude-sonnet-4-5',
    charsPerToken: 3.8,
    safetyMargin: 0.10
  },
  tierBudgets: {
    tier0MaxTokens: 50,
    tier1MaxTokens: 500
  },
  compressionWorker: {
    maxConcurrency: 3,
    rateLimitPauseMs: 60000,
    maxRetries: 3,
    staleTimeoutMs: 300000,
    fidelityThreshold: 0.7
  },
  rebalancer: {
    decayLambda: 0.1,
    rebalanceIntervalMs: 604800000
  },
  vectorIndex: {
    dimensions: 1536,
    rebuildAfterBatchSize: 10
  },
  embeddingCache: {
    maxSize: 200,
    ttlMs: 3600000
  },
  retrieval: {
    scorerWeights: {
      semanticSimilarity: 0.7,
      accessDecay: 0.3
    }
  },
  yaml: {
    indent: YAML_DEFAULT_CONFIG.indent,
    lineWidth: YAML_DEFAULT_CONFIG.lineWidth
  }
};

export type Config = typeof DEFAULT_CONFIG;
export type ConfigOverrides = DeepPartial<Config>;

export function createConfig(overrides?: ConfigOverrides): Config;
export function createConfig(overrides: ConfigOverrides = {}): Config {
  return deepMerge(DEFAULT_CONFIG, overrides);
}
