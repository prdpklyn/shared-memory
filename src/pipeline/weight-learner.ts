import type { ScorerWeights, TaskType, TracePackedItem } from './types.js';
import { TASK_TYPES } from './types.js';
import type { SqliteTraceLogger, TraceFeedbackExample } from './trace-logger.js';
import { __internal as scorerInternal } from './scorer.js';

export type WeightLearnerConfig = {
  alpha?: number;
  minExamples?: number;
  minWeight?: number;
  maxDelta?: number;
  historyLimit?: number;
};

const SIGNAL_KEYS: Array<keyof ScorerWeights> = [
  'semanticSimilarity',
  'decayScore',
  'sessionRecency',
  'graphRank',
  'decisionValue'
];

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.min(1, value));
}

function normalizeWeights(weights: ScorerWeights, floor: number): ScorerWeights {
  const bounded = {
    semanticSimilarity: Math.max(floor, clampUnit(weights.semanticSimilarity)),
    decayScore: Math.max(floor, clampUnit(weights.decayScore)),
    sessionRecency: Math.max(floor, clampUnit(weights.sessionRecency)),
    graphRank: Math.max(floor, clampUnit(weights.graphRank)),
    decisionValue: Math.max(floor, clampUnit(weights.decisionValue))
  };

  const total = Object.values(bounded).reduce((sum, value) => sum + value, 0);
  if (total <= 0) {
    const fallback = 1 / SIGNAL_KEYS.length;
    return {
      semanticSimilarity: fallback,
      decayScore: fallback,
      sessionRecency: fallback,
      graphRank: fallback,
      decisionValue: fallback
    };
  }

  return {
    semanticSimilarity: bounded.semanticSimilarity / total,
    decayScore: bounded.decayScore / total,
    sessionRecency: bounded.sessionRecency / total,
    graphRank: bounded.graphRank / total,
    decisionValue: bounded.decisionValue / total
  };
}

function addWeights(target: ScorerWeights, source: ScorerWeights, multiplier: number): void {
  for (const key of SIGNAL_KEYS) {
    target[key] += source[key] * multiplier;
  }
}

function clampShift(current: ScorerWeights, candidate: ScorerWeights, maxDelta: number): ScorerWeights {
  const shifted = {} as ScorerWeights;

  for (const key of SIGNAL_KEYS) {
    shifted[key] = Math.max(
      0,
      Math.min(1, candidate[key], current[key] + maxDelta)
    );
    shifted[key] = Math.max(shifted[key], current[key] - maxDelta);
  }

  return shifted;
}

function averageSignalProfile(packedItems: TracePackedItem[]): ScorerWeights | null {
  let weightTotal = 0;
  const aggregate: ScorerWeights = {
    semanticSimilarity: 0,
    decayScore: 0,
    sessionRecency: 0,
    graphRank: 0,
    decisionValue: 0
  };

  for (const item of packedItems) {
    if (item.signals === undefined) {
      continue;
    }

    const itemWeight = Math.max(0.01, item.score);
    aggregate.semanticSimilarity += clampUnit(item.signals.semanticSimilarity) * itemWeight;
    aggregate.decayScore += clampUnit(item.signals.decayScore) * itemWeight;
    aggregate.sessionRecency += clampUnit(item.signals.sessionRecency) * itemWeight;
    aggregate.graphRank += clampUnit(item.signals.graphRank) * itemWeight;
    aggregate.decisionValue += clampUnit(item.signals.decisionValue) * itemWeight;
    weightTotal += itemWeight;
  }

  if (weightTotal <= 0) {
    return null;
  }

  return {
    semanticSimilarity: aggregate.semanticSimilarity / weightTotal,
    decayScore: aggregate.decayScore / weightTotal,
    sessionRecency: aggregate.sessionRecency / weightTotal,
    graphRank: aggregate.graphRank / weightTotal,
    decisionValue: aggregate.decisionValue / weightTotal
  };
}

function defaultQuality(outcome: TraceFeedbackExample['feedback']['outcome']): number {
  switch (outcome) {
    case 'success':
      return 1;
    case 'partial':
      return 0.65;
    case 'miss':
      return 0.85;
  }
}

function applyMissedFileHint(target: ScorerWeights, missedFileCount: number): void {
  if (missedFileCount <= 0) {
    return;
  }

  const hintStrength = Math.min(1, missedFileCount / 3);
  target.graphRank += 0.2 * hintStrength;
  target.semanticSimilarity += 0.05 * hintStrength;
}

export class TraceWeightLearner {
  private readonly traceLogger: SqliteTraceLogger;
  private readonly alpha: number;
  private readonly minExamples: number;
  private readonly minWeight: number;
  private readonly maxDelta: number;
  private readonly historyLimit: number;

  public constructor(traceLogger: SqliteTraceLogger, config: WeightLearnerConfig = {}) {
    this.traceLogger = traceLogger;
    this.alpha = clampUnit(config.alpha ?? 0.1);
    this.minExamples = Math.max(1, Math.floor(config.minExamples ?? 3));
    this.minWeight = Math.max(0.001, Math.min(0.2, config.minWeight ?? 0.05));
    this.maxDelta = Math.max(0.01, Math.min(0.3, config.maxDelta ?? 0.08));
    this.historyLimit = Math.max(10, Math.floor(config.historyLimit ?? 200));
  }

  public computeProfiles(
    currentProfiles: Record<TaskType, ScorerWeights>
  ): Partial<Record<TaskType, ScorerWeights>> {
    const updates: Partial<Record<TaskType, ScorerWeights>> = {};

    for (const taskType of TASK_TYPES) {
      const current = currentProfiles[taskType];
      const examples = this.traceLogger.listFeedbackExamples(taskType, this.historyLimit);
      if (examples.length < this.minExamples) {
        continue;
      }

      const learned = this.computeTaskProfile(current, examples);
      updates[taskType] = learned;
    }

    return updates;
  }

  private computeTaskProfile(
    current: ScorerWeights,
    examples: TraceFeedbackExample[]
  ): ScorerWeights {
    const empirical: ScorerWeights = {
      semanticSimilarity: 0,
      decayScore: 0,
      sessionRecency: 0,
      graphRank: 0,
      decisionValue: 0
    };

    for (const example of examples) {
      const profile = averageSignalProfile(example.trace.packedItems);
      const quality = clampUnit(example.feedback.qualitySignal ?? defaultQuality(example.feedback.outcome));
      if (profile !== null) {
        if (example.feedback.outcome === 'success') {
          addWeights(empirical, profile, quality);
        } else if (example.feedback.outcome === 'partial') {
          addWeights(empirical, profile, 0.5 * quality);
        } else {
          addWeights(empirical, profile, -0.5 * quality);
        }
      }

      applyMissedFileHint(empirical, example.feedback.missedFiles?.length ?? 0);
    }

    const normalizedEmpirical = normalizeWeights(empirical, this.minWeight);
    const blended = normalizeWeights({
      semanticSimilarity: (1 - this.alpha) * current.semanticSimilarity + this.alpha * normalizedEmpirical.semanticSimilarity,
      decayScore: (1 - this.alpha) * current.decayScore + this.alpha * normalizedEmpirical.decayScore,
      sessionRecency: (1 - this.alpha) * current.sessionRecency + this.alpha * normalizedEmpirical.sessionRecency,
      graphRank: (1 - this.alpha) * current.graphRank + this.alpha * normalizedEmpirical.graphRank,
      decisionValue: (1 - this.alpha) * current.decisionValue + this.alpha * normalizedEmpirical.decisionValue
    }, this.minWeight);

    return normalizeWeights(clampShift(current, blended, this.maxDelta), this.minWeight);
  }
}

export const __internal = Object.freeze({
  SIGNAL_KEYS,
  averageSignalProfile,
  normalizeWeights,
  clampShift,
  defaultQuality,
  applyMissedFileHint,
  DEFAULT_TASK_TYPE_PROFILES: scorerInternal.DEFAULT_TASK_TYPE_PROFILES
});
