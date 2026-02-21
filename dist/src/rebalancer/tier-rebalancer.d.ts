import type { TokenCounter } from '../core/types.js';
import type { MemoryStore } from '../storage/memory-store.js';
export interface RebalanceResult {
    promotions: number;
    demotions: number;
    unchanged: number;
    newTier1TokenEstimate: number;
}
export type RebalancerVectorIndex = {
    rebuild(): void;
};
export type TierRebalancerDependencies = {
    store: MemoryStore;
    tokenCounter: TokenCounter;
    vectorIndex: RebalancerVectorIndex;
    decayLambda: number;
    tierBudgets: {
        tier1MaxTokens: number;
    };
    nowProvider?: () => Date;
};
export declare class TierRebalancer {
    private readonly store;
    private readonly tokenCounter;
    private readonly vectorIndex;
    private readonly decayLambda;
    private readonly tier1MaxTokens;
    private readonly nowProvider;
    constructor({ store, tokenCounter, vectorIndex, decayLambda, tierBudgets, nowProvider }: TierRebalancerDependencies);
    dryRun(): Promise<RebalanceResult>;
    rebalance(): Promise<RebalanceResult>;
    private buildPlan;
    private applyRebalanceTransaction;
    private updateDecayScores;
    private buildTierZeroIndex;
    private buildTopicEmbeddings;
}
