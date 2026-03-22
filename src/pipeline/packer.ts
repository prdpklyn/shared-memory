import { cosineSimilarity } from '../retrieval/tier-zero-filter.js';

import type {
  CandidateSourceType,
  DroppedCandidateDecision,
  PackResult,
  ScoredCandidate,
  SourceBudgetRatios
} from './types.js';

export type PackerConfig = {
  tokenBudget: number;
  diversityPenalty?: number;
  overlapThreshold?: number;
  sourceBudgetRatios?: Partial<SourceBudgetRatios>;
};

const DEFAULT_SOURCE_BUDGET_RATIOS: SourceBudgetRatios = {
  memory: 1,
  graph: 1,
  session: 1,
  convention: 1,
  custom: 1
};

function compareByUtility(left: ScoredCandidate, right: ScoredCandidate): number {
  if (left.utilityPerToken !== right.utilityPerToken) {
    return right.utilityPerToken - left.utilityPerToken;
  }

  if (left.score !== right.score) {
    return right.score - left.score;
  }

  return left.candidate.id.localeCompare(right.candidate.id);
}

function resolveSourceBudgetRatios(
  ratios?: Partial<SourceBudgetRatios>
): SourceBudgetRatios {
  return {
    memory: ratios?.memory ?? DEFAULT_SOURCE_BUDGET_RATIOS.memory,
    graph: ratios?.graph ?? DEFAULT_SOURCE_BUDGET_RATIOS.graph,
    session: ratios?.session ?? DEFAULT_SOURCE_BUDGET_RATIOS.session,
    convention: ratios?.convention ?? DEFAULT_SOURCE_BUDGET_RATIOS.convention,
    custom: ratios?.custom ?? DEFAULT_SOURCE_BUDGET_RATIOS.custom
  };
}

function computeOverlapPenalty(
  candidate: ScoredCandidate,
  selected: ScoredCandidate[],
  diversityPenalty: number,
  overlapThreshold: number
): number {
  if (candidate.candidate.embedding === null) {
    return 0;
  }

  let penalty = 0;
  for (const entry of selected) {
    if (entry.candidate.embedding === null) {
      continue;
    }

    const overlap = cosineSimilarity(candidate.candidate.embedding, entry.candidate.embedding);
    if (overlap > overlapThreshold) {
      penalty += diversityPenalty * (overlap - overlapThreshold);
    }
  }

  return penalty;
}

function computeDiversityScore(selected: ScoredCandidate[]): number {
  if (selected.length < 2) {
    return 1;
  }

  let pairs = 0;
  let totalDistance = 0;
  for (let index = 0; index < selected.length; index += 1) {
    const left = selected[index];
    if (left?.candidate.embedding === null || left?.candidate.embedding === undefined) {
      continue;
    }

    for (let otherIndex = index + 1; otherIndex < selected.length; otherIndex += 1) {
      const right = selected[otherIndex];
      if (right?.candidate.embedding === null || right?.candidate.embedding === undefined) {
        continue;
      }

      totalDistance += 1 - cosineSimilarity(left.candidate.embedding, right.candidate.embedding);
      pairs += 1;
    }
  }

  if (pairs === 0) {
    return 1;
  }

  return totalDistance / pairs;
}

export class DiversityAwareBudgetPacker {
  public pack(scored: ScoredCandidate[], config: PackerConfig): PackResult {
    const tokenBudget = Math.max(0, Math.floor(config.tokenBudget));
    if (tokenBudget <= 0 || scored.length === 0) {
      return {
        selected: [],
        dropped: tokenBudget <= 0
          ? [...scored].sort(compareByUtility).map((candidate) => ({
              candidateId: candidate.candidate.id,
              sourceType: candidate.candidate.sourceType,
              reason: 'budget',
              detail: 'The requested token budget is zero, so no candidates can be packed.',
              tokenCount: Math.max(0, candidate.candidate.tokenCount),
              score: candidate.score,
              utilityPerToken: candidate.utilityPerToken,
              remainingBudget: 0
            }))
          : [],
        totalTokens: 0,
        budgetUsed: 0,
        droppedCount: scored.length,
        diversityScore: 0
      };
    }

    const diversityPenalty = config.diversityPenalty ?? 0.3;
    const overlapThreshold = config.overlapThreshold ?? 0.7;
    const sourceBudgetRatios = resolveSourceBudgetRatios(config.sourceBudgetRatios);

    const selected: ScoredCandidate[] = [];
    const dropped: DroppedCandidateDecision[] = [];
    const sourceTokens: Record<CandidateSourceType, number> = {
      memory: 0,
      graph: 0,
      session: 0,
      convention: 0,
      custom: 0
    };
    let usedTokens = 0;

    for (const candidate of [...scored].sort(compareByUtility)) {
      const candidateTokens = Math.max(0, candidate.candidate.tokenCount);
      if (candidateTokens === 0) {
        dropped.push({
          candidateId: candidate.candidate.id,
          sourceType: candidate.candidate.sourceType,
          reason: 'zero_tokens',
          detail: 'Candidate token count resolved to zero.',
          tokenCount: candidateTokens,
          score: candidate.score,
          utilityPerToken: candidate.utilityPerToken,
          remainingBudget: Math.max(0, tokenBudget - usedTokens)
        });
        continue;
      }

      if (usedTokens + candidateTokens > tokenBudget) {
        dropped.push({
          candidateId: candidate.candidate.id,
          sourceType: candidate.candidate.sourceType,
          reason: 'budget',
          detail: `Candidate would exceed the remaining token budget by ${usedTokens + candidateTokens - tokenBudget} tokens.`,
          tokenCount: candidateTokens,
          score: candidate.score,
          utilityPerToken: candidate.utilityPerToken,
          remainingBudget: Math.max(0, tokenBudget - usedTokens)
        });
        continue;
      }

      const sourceType = candidate.candidate.sourceType;
      const sourceCap = tokenBudget * sourceBudgetRatios[sourceType];
      if (sourceTokens[sourceType] + candidateTokens > sourceCap) {
        dropped.push({
          candidateId: candidate.candidate.id,
          sourceType,
          reason: 'source_cap',
          detail: `Candidate would exceed the ${sourceType} source cap.`,
          tokenCount: candidateTokens,
          score: candidate.score,
          utilityPerToken: candidate.utilityPerToken,
          remainingBudget: Math.max(0, tokenBudget - usedTokens),
          sourceCap
        });
        continue;
      }

      const overlapPenalty = computeOverlapPenalty(
        candidate,
        selected,
        diversityPenalty,
        overlapThreshold
      );
      const marginalGain = candidate.score - overlapPenalty;
      if (marginalGain <= 0) {
        dropped.push({
          candidateId: candidate.candidate.id,
          sourceType,
          reason: 'diversity',
          detail: 'Candidate was too redundant with already-selected items after diversity penalty.',
          tokenCount: candidateTokens,
          score: candidate.score,
          utilityPerToken: candidate.utilityPerToken,
          remainingBudget: Math.max(0, tokenBudget - usedTokens),
          overlapPenalty,
          marginalGain
        });
        continue;
      }

      selected.push(candidate);
      usedTokens += candidateTokens;
      sourceTokens[sourceType] += candidateTokens;
    }

    return {
      selected: [...selected].sort((left, right) => {
        if (left.score !== right.score) {
          return right.score - left.score;
        }

        return left.candidate.id.localeCompare(right.candidate.id);
      }),
      dropped,
      totalTokens: usedTokens,
      budgetUsed: usedTokens / tokenBudget,
      droppedCount: Math.max(0, scored.length - selected.length),
      diversityScore: computeDiversityScore(selected)
    };
  }
}

export class BudgetPacker extends DiversityAwareBudgetPacker {}

export const __internal = Object.freeze({
  compareByUtility,
  computeDiversityScore,
  resolveSourceBudgetRatios
});
