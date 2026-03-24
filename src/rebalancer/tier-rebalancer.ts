import type { ArchiveReason, MemoryChunk, Tier, TierZeroIndex, TokenCounter } from '../core/types.js';
import type { MemoryStore } from '../storage/memory-store.js';

import { calculateDecayScore } from './decay-function.js';

const DEFAULT_TIER_ZERO_INDEX_ID = 'tier-zero-index';
const ARCHIVE_DECAY_THRESHOLD = 0.01;
const ARCHIVE_STALE_MS = 30 * 24 * 60 * 60 * 1000;
const ARCHIVE_REASON: ArchiveReason = 'stale_zero_access';

type RebalanceAssignment = {
  chunk: MemoryChunk;
  decayScore: number;
  tokenEstimate: number;
  targetTier: Tier;
};

type ArchivedAssignment = {
  chunk: MemoryChunk;
  decayScore: number;
  archiveReason: ArchiveReason;
};

type RebalancePlan = {
  activeAssignments: RebalanceAssignment[];
  archivedAssignments: ArchivedAssignment[];
  tierChanges: Array<{ id: string; tier: Tier }>;
  promotedChunkIds: string[];
  previousTierZeroIndex: TierZeroIndex | null;
  result: RebalanceResult;
};

export interface RebalanceResult {
  promotions: number;
  demotions: number;
  unchanged: number;
  archived: number;
  newTier1TokenEstimate: number;
}

export type RebalancerVectorIndex = {
  remove(id: string): void;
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

function getChunkText(chunk: MemoryChunk): string {
  return chunk.compressedContent ?? chunk.content;
}

function cloneChunkWithRebalanceUpdates(chunk: MemoryChunk, targetTier: Tier, decayScore: number): MemoryChunk {
  return {
    ...chunk,
    tier: targetTier,
    decayScore
  };
}

function compareAssignments(left: RebalanceAssignment, right: RebalanceAssignment): number {
  if (left.decayScore !== right.decayScore) {
    return right.decayScore - left.decayScore;
  }

  return left.chunk.id.localeCompare(right.chunk.id);
}

function detectEmbeddingDimensions(embeddings: Record<string, number[]>): number {
  for (const embedding of Object.values(embeddings)) {
    if (embedding.length > 0) {
      return embedding.length;
    }
  }

  return 0;
}

export class TierRebalancer {
  private readonly store: MemoryStore;
  private readonly tokenCounter: TokenCounter;
  private readonly vectorIndex: RebalancerVectorIndex;
  private readonly decayLambda: number;
  private readonly tier1MaxTokens: number;
  private readonly nowProvider: () => Date;

  public constructor({
    store,
    tokenCounter,
    vectorIndex,
    decayLambda,
    tierBudgets,
    nowProvider
  }: TierRebalancerDependencies) {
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

  public async dryRun(): Promise<RebalanceResult> {
    const plan = this.buildPlan(this.nowProvider());
    return plan.result;
  }

  public async rebalance(): Promise<RebalanceResult> {
    const now = this.nowProvider();
    const plan = this.buildPlan(now);

    if (plan.activeAssignments.length === 0 && plan.archivedAssignments.length === 0) {
      this.vectorIndex.rebuild();
      return plan.result;
    }

    const timestamp = now.toISOString();
    this.applyRebalanceTransaction(plan, timestamp);
    for (const archived of plan.archivedAssignments) {
      this.vectorIndex.remove(archived.chunk.id);
    }
    this.vectorIndex.rebuild();

    return plan.result;
  }

  private buildPlan(now: Date): RebalancePlan {
    const allChunks = this.store.getAllForRebalancing();
    const previousTierZeroIndex = this.store.getTierZeroIndex();
    const scored = allChunks.map((chunk) => ({
      chunk,
      decayScore: this.calculateDecayScoreForRebalance(chunk, now),
      tokenEstimate: this.tokenCounter.estimateTokens(getChunkText(chunk))
    }));
    const archivedAssignments: ArchivedAssignment[] = [];
    const activeAssignments: RebalanceAssignment[] = [];

    for (const assignment of scored) {
      if (this.shouldArchive(assignment.chunk, assignment.decayScore, now)) {
        archivedAssignments.push({
          chunk: assignment.chunk,
          decayScore: assignment.decayScore,
          archiveReason: ARCHIVE_REASON
        });
        continue;
      }

      activeAssignments.push({
        ...assignment,
        targetTier: 2
      });
    }

    activeAssignments.sort(compareAssignments);

    let tierOneTokenTotal = 0;
    for (const assignment of activeAssignments) {
      const nextTierOneTotal = tierOneTokenTotal + assignment.tokenEstimate;
      if (nextTierOneTotal <= this.tier1MaxTokens) {
        assignment.targetTier = 1;
        tierOneTokenTotal = nextTierOneTotal;
      }
    }

    const tierChanges: Array<{ id: string; tier: Tier }> = [];
    const promotedChunkIds: string[] = [];
    let promotions = 0;
    let demotions = 0;
    let unchanged = 0;

    for (const assignment of activeAssignments) {
      if (assignment.chunk.tier === assignment.targetTier) {
        unchanged += 1;
      } else {
        tierChanges.push({
          id: assignment.chunk.id,
          tier: assignment.targetTier
        });

        if (assignment.chunk.tier === 2 && assignment.targetTier === 1) {
          promotions += 1;
          promotedChunkIds.push(assignment.chunk.id);
        } else if (assignment.chunk.tier === 1 && assignment.targetTier === 2) {
          demotions += 1;
        }
      }
    }

    return {
      activeAssignments,
      archivedAssignments,
      tierChanges,
      promotedChunkIds,
      previousTierZeroIndex,
      result: {
        promotions,
        demotions,
        unchanged,
        archived: archivedAssignments.length,
        newTier1TokenEstimate: tierOneTokenTotal
      }
    };
  }

  private applyRebalanceTransaction(plan: RebalancePlan, timestamp: string): void {
    this.store.runInTransaction(() => {
      this.updateDecayScores(plan.activeAssignments, timestamp);
      this.store.batchUpdateTiers(plan.tierChanges);
      this.store.archiveChunks(plan.archivedAssignments, timestamp);
      this.store.upsertTierZeroIndex(this.buildTierZeroIndex(plan, timestamp));
      this.store.markChunksPendingCompression(plan.promotedChunkIds, timestamp);
    });
  }

  private updateDecayScores(assignments: RebalanceAssignment[], timestamp: string): void {
    this.store.batchUpdateDecayScores(
      assignments.map((assignment) => ({
        id: assignment.chunk.id,
        decayScore: assignment.decayScore
      })),
      timestamp
    );
  }

  private buildTierZeroIndex(plan: RebalancePlan, timestamp: string): TierZeroIndex {
    const tierOneChunks = plan.activeAssignments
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

  private buildTopicEmbeddings(
    tierOneChunks: MemoryChunk[],
    previousTierZeroIndex: TierZeroIndex | null
  ): Record<string, number[]> {
    const previousEmbeddings = previousTierZeroIndex?.topicEmbeddings ?? {};
    const fallbackDimensions = detectEmbeddingDimensions(previousEmbeddings);
    const nextEmbeddings: Record<string, number[]> = {};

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

  private shouldArchive(chunk: MemoryChunk, decayScore: number, now: Date): boolean {
    if (chunk.pinned || chunk.accessCount !== 0 || decayScore > ARCHIVE_DECAY_THRESHOLD) {
      return false;
    }

    const lastRelevantTimestamp = chunk.lastAccessedAt ?? chunk.createdAt;
    const lastRelevantTime = Date.parse(lastRelevantTimestamp);
    if (!Number.isFinite(lastRelevantTime)) {
      return false;
    }

    return now.getTime() - lastRelevantTime >= ARCHIVE_STALE_MS;
  }

  private calculateDecayScoreForRebalance(chunk: MemoryChunk, now: Date): number {
    if (chunk.pinned) {
      return 1;
    }

    if (chunk.accessCount === 0) {
      const lastRelevantTimestamp = chunk.lastAccessedAt ?? chunk.createdAt;
      const lastRelevantTime = Date.parse(lastRelevantTimestamp);
      if (!Number.isFinite(lastRelevantTime)) {
        return 1;
      }

      return now.getTime() - lastRelevantTime >= ARCHIVE_STALE_MS
        ? ARCHIVE_DECAY_THRESHOLD
        : 1;
    }

    return calculateDecayScore(chunk.accessCount, chunk.lastAccessedAt, now, this.decayLambda);
  }

}
