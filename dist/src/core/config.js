import { YAML_DEFAULT_CONFIG } from '../formatter/memory-formatter.js';
function isPlainRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function deepMerge(base, overrides) {
    const merged = { ...base };
    for (const key of Object.keys(overrides)) {
        const overrideValue = overrides[key];
        if (overrideValue === undefined) {
            continue;
        }
        const baseValue = base[key];
        if (isPlainRecord(baseValue) && isPlainRecord(overrideValue)) {
            merged[key] = deepMerge(baseValue, overrideValue);
            continue;
        }
        merged[key] = overrideValue;
    }
    return merged;
}
export const DEFAULT_CONFIG = {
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
        staleTimeoutMs: 300000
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
    yaml: {
        indent: YAML_DEFAULT_CONFIG.indent,
        lineWidth: YAML_DEFAULT_CONFIG.lineWidth
    }
};
export function createConfig(overrides = {}) {
    return deepMerge(DEFAULT_CONFIG, overrides);
}
//# sourceMappingURL=config.js.map