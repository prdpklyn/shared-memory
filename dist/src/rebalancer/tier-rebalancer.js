import { calculateDecayScore } from './decay-function.js';
const DEFAULT_TIER_ZERO_INDEX_ID = 'tier-zero-index';
function getChunkText(chunk) {
    return chunk.compressedContent ?? chunk.content;
}
function cloneChunkWithRebalanceUpdates(chunk, targetTier, decayScore) {
    return {
        ...chunk,
        tier: targetTier,
        decayScore
    };
}
function compareAssignments(left, right) {
    if (left.decayScore !== right.decayScore) {
        return right.decayScore - left.decayScore;
    }
    return left.chunk.id.localeCompare(right.chunk.id);
}
function detectEmbeddingDimensions(embeddings) {
    for (const embedding of Object.values(embeddings)) {
        if (embedding.length > 0) {
            return embedding.length;
        }
    }
    return 0;
}
export class TierRebalancer {
    store;
    tokenCounter;
    vectorIndex;
    decayLambda;
    tier1MaxTokens;
    nowProvider;
    constructor({ store, tokenCounter, vectorIndex, decayLambda, tierBudgets, nowProvider }) {
        if (!Number.isFinite(decayLambda) || decayLambda < 0) {
            throw new Error('decayLambda must be a non-negative finite number');
        }
        if (!Number.isFinite(tierBudgets.tier1MaxTokens) || tierBudgets.tier1MaxTokens < 0) {
            throw new Error('tier1MaxTokens must be a non-negative finite number');
        }
        this.store = store;
        this.tokenCounter = tokenCounter;
        this.vectorIndex = vectorIndex;
        this.decayLambda = decayLambda;
        this.tier1MaxTokens = tierBudgets.tier1MaxTokens;
        this.nowProvider = nowProvider ?? (() => new Date());
    }
    async dryRun() {
        const plan = this.buildPlan(this.nowProvider());
        return plan.result;
    }
    async rebalance() {
        const now = this.nowProvider();
        const plan = this.buildPlan(now);
        if (plan.assignments.length === 0) {
            this.vectorIndex.rebuild();
            return plan.result;
        }
        const timestamp = now.toISOString();
        this.applyRebalanceTransaction(plan, timestamp);
        this.vectorIndex.rebuild();
        return plan.result;
    }
    buildPlan(now) {
        const allChunks = this.store.getAllForRebalancing();
        const previousTierZeroIndex = this.store.getTierZeroIndex();
        const scored = allChunks.map((chunk) => ({
            chunk,
            decayScore: calculateDecayScore(chunk.accessCount, chunk.lastAccessedAt, now, this.decayLambda),
            tokenEstimate: this.tokenCounter.estimateTokens(getChunkText(chunk)),
            targetTier: 2
        }));
        scored.sort(compareAssignments);
        let tierOneTokenTotal = 0;
        for (const assignment of scored) {
            const nextTierOneTotal = tierOneTokenTotal + assignment.tokenEstimate;
            if (nextTierOneTotal <= this.tier1MaxTokens) {
                assignment.targetTier = 1;
                tierOneTokenTotal = nextTierOneTotal;
            }
        }
        const tierChanges = [];
        const promotedChunkIds = [];
        let promotions = 0;
        let demotions = 0;
        let unchanged = 0;
        for (const assignment of scored) {
            if (assignment.chunk.tier === assignment.targetTier) {
                unchanged += 1;
            }
            else {
                tierChanges.push({
                    id: assignment.chunk.id,
                    tier: assignment.targetTier
                });
                if (assignment.chunk.tier === 2 && assignment.targetTier === 1) {
                    promotions += 1;
                    promotedChunkIds.push(assignment.chunk.id);
                }
                else if (assignment.chunk.tier === 1 && assignment.targetTier === 2) {
                    demotions += 1;
                }
            }
        }
        return {
            assignments: scored,
            tierChanges,
            promotedChunkIds,
            previousTierZeroIndex,
            result: {
                promotions,
                demotions,
                unchanged,
                newTier1TokenEstimate: tierOneTokenTotal
            }
        };
    }
    applyRebalanceTransaction(plan, timestamp) {
        this.store.runInTransaction(() => {
            this.updateDecayScores(plan.assignments, timestamp);
            this.store.batchUpdateTiers(plan.tierChanges);
            this.store.upsertTierZeroIndex(this.buildTierZeroIndex(plan, timestamp));
            this.store.markChunksPendingCompression(plan.promotedChunkIds, timestamp);
        });
    }
    updateDecayScores(assignments, timestamp) {
        this.store.batchUpdateDecayScores(assignments.map((assignment) => ({
            id: assignment.chunk.id,
            decayScore: assignment.decayScore
        })), timestamp);
    }
    buildTierZeroIndex(plan, timestamp) {
        const tierOneChunks = plan.assignments
            .filter((assignment) => assignment.targetTier === 1)
            .map((assignment) => cloneChunkWithRebalanceUpdates(assignment.chunk, 1, assignment.decayScore));
        const content = tierOneChunks.map((chunk) => getChunkText(chunk)).join('\n\n');
        const topicEmbeddings = this.buildTopicEmbeddings(tierOneChunks, plan.previousTierZeroIndex);
        return {
            id: plan.previousTierZeroIndex?.id ?? DEFAULT_TIER_ZERO_INDEX_ID,
            content,
            topics: Object.keys(topicEmbeddings),
            topicEmbeddings,
            tokenEstimate: plan.result.newTier1TokenEstimate,
            updatedAt: timestamp
        };
    }
    buildTopicEmbeddings(tierOneChunks, previousTierZeroIndex) {
        const previousEmbeddings = previousTierZeroIndex?.topicEmbeddings ?? {};
        const fallbackDimensions = detectEmbeddingDimensions(previousEmbeddings);
        const nextEmbeddings = {};
        for (const chunk of tierOneChunks) {
            if (Object.prototype.hasOwnProperty.call(nextEmbeddings, chunk.topic)) {
                continue;
            }
            const existingEmbedding = previousEmbeddings[chunk.topic];
            if (existingEmbedding !== undefined && existingEmbedding.length > 0) {
                nextEmbeddings[chunk.topic] = [...existingEmbedding];
                continue;
            }
            if (fallbackDimensions > 0) {
                nextEmbeddings[chunk.topic] = Array.from({ length: fallbackDimensions }, () => 0);
            }
        }
        return nextEmbeddings;
    }
}
//# sourceMappingURL=tier-rebalancer.js.map