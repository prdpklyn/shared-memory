import type {
  Candidate,
  ScoredCandidate,
  ScorerWeights,
  TaskType
} from './types.js';

export type ScorerConfig = {
  weights?: Partial<Record<TaskType, Partial<ScorerWeights>>>;
};

const DEFAULT_TASK_TYPE_PROFILES: Record<TaskType, ScorerWeights> = {
  bug_fix: {
    semanticSimilarity: 0.3,
    decayScore: 0.1,
    sessionRecency: 0.3,
    graphRank: 0.2,
    decisionValue: 0.1
  },
  architecture: {
    semanticSimilarity: 0.25,
    decayScore: 0.25,
    sessionRecency: 0.1,
    graphRank: 0.2,
    decisionValue: 0.2
  },
  follow_up: {
    semanticSimilarity: 0.15,
    decayScore: 0.05,
    sessionRecency: 0.5,
    graphRank: 0.1,
    decisionValue: 0.2
  },
  exploration: {
    semanticSimilarity: 0.45,
    decayScore: 0.15,
    sessionRecency: 0.05,
    graphRank: 0.25,
    decisionValue: 0.1
  },
  general: {
    semanticSimilarity: 0.3,
    decayScore: 0.2,
    sessionRecency: 0.15,
    graphRank: 0.2,
    decisionValue: 0.15
  }
};

function clampSignal(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.min(1, value));
}

function normalizeWeights(weights: Partial<ScorerWeights> | undefined, fallback: ScorerWeights): ScorerWeights {
  const candidate: ScorerWeights = {
    semanticSimilarity: weights?.semanticSimilarity ?? fallback.semanticSimilarity,
    decayScore: weights?.decayScore ?? fallback.decayScore,
    sessionRecency: weights?.sessionRecency ?? fallback.sessionRecency,
    graphRank: weights?.graphRank ?? fallback.graphRank,
    decisionValue: weights?.decisionValue ?? fallback.decisionValue
  };

  const sanitized: ScorerWeights = {
    semanticSimilarity: clampSignal(candidate.semanticSimilarity),
    decayScore: clampSignal(candidate.decayScore),
    sessionRecency: clampSignal(candidate.sessionRecency),
    graphRank: clampSignal(candidate.graphRank),
    decisionValue: clampSignal(candidate.decisionValue)
  };

  const total = Object.values(sanitized).reduce((sum, value) => sum + value, 0);
  if (total <= 0) {
    return fallback;
  }

  return {
    semanticSimilarity: sanitized.semanticSimilarity / total,
    decayScore: sanitized.decayScore / total,
    sessionRecency: sanitized.sessionRecency / total,
    graphRank: sanitized.graphRank / total,
    decisionValue: sanitized.decisionValue / total
  };
}

function compareByScore(left: ScoredCandidate, right: ScoredCandidate): number {
  if (left.utilityPerToken !== right.utilityPerToken) {
    return right.utilityPerToken - left.utilityPerToken;
  }

  if (left.score !== right.score) {
    return right.score - left.score;
  }

  return left.candidate.id.localeCompare(right.candidate.id);
}

export class AdaptiveCandidateScorer {
  private readonly taskTypeProfiles: Record<TaskType, ScorerWeights>;

  public constructor(config: ScorerConfig = {}) {
    this.taskTypeProfiles = {
      bug_fix: normalizeWeights(config.weights?.bug_fix, DEFAULT_TASK_TYPE_PROFILES.bug_fix),
      architecture: normalizeWeights(config.weights?.architecture, DEFAULT_TASK_TYPE_PROFILES.architecture),
      follow_up: normalizeWeights(config.weights?.follow_up, DEFAULT_TASK_TYPE_PROFILES.follow_up),
      exploration: normalizeWeights(config.weights?.exploration, DEFAULT_TASK_TYPE_PROFILES.exploration),
      general: normalizeWeights(config.weights?.general, DEFAULT_TASK_TYPE_PROFILES.general)
    };
  }

  public score(candidates: Candidate[], taskType: TaskType): ScoredCandidate[] {
    const weights = this.taskTypeProfiles[taskType] ?? this.taskTypeProfiles.general;
    const scored = candidates.map((candidate) => {
      const score = weights.semanticSimilarity * clampSignal(candidate.signals.semanticSimilarity)
        + weights.decayScore * clampSignal(candidate.signals.decayScore)
        + weights.sessionRecency * clampSignal(candidate.signals.sessionRecency)
        + weights.graphRank * clampSignal(candidate.signals.graphRank)
        + weights.decisionValue * clampSignal(candidate.signals.decisionValue);

      return {
        candidate,
        score,
        utilityPerToken: score / Math.max(1, candidate.tokenCount)
      };
    });

    return scored.sort(compareByScore);
  }

  public getWeights(taskType: TaskType): ScorerWeights {
    return this.taskTypeProfiles[taskType] ?? this.taskTypeProfiles.general;
  }

  public getAllWeights(): Record<TaskType, ScorerWeights> {
    return {
      bug_fix: { ...this.taskTypeProfiles.bug_fix },
      architecture: { ...this.taskTypeProfiles.architecture },
      follow_up: { ...this.taskTypeProfiles.follow_up },
      exploration: { ...this.taskTypeProfiles.exploration },
      general: { ...this.taskTypeProfiles.general }
    };
  }

  public updateWeights(taskType: TaskType, weights: Partial<ScorerWeights>): ScorerWeights {
    const current = this.taskTypeProfiles[taskType] ?? this.taskTypeProfiles.general;
    const normalized = normalizeWeights(weights, current);
    this.taskTypeProfiles[taskType] = normalized;
    return normalized;
  }

  public applyLearnedWeights(
    profiles: Partial<Record<TaskType, Partial<ScorerWeights>>>
  ): Record<TaskType, ScorerWeights> {
    for (const taskType of Object.keys(profiles) as TaskType[]) {
      const weights = profiles[taskType];
      if (weights === undefined) {
        continue;
      }

      this.updateWeights(taskType, weights);
    }

    return this.getAllWeights();
  }
}

export class AdaptiveScorer extends AdaptiveCandidateScorer {}

export const __internal = Object.freeze({
  clampSignal,
  normalizeWeights,
  DEFAULT_TASK_TYPE_PROFILES
});
