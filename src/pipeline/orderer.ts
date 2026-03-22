import type { MemoryScope } from '../core/types.js';
import { buildPassiveFooter } from './footer.js';
import type {
  CandidateSourceType,
  OrderedPack,
  PackMetadata,
  PackResult,
  ScoredCandidate,
  TaskType
} from './types.js';

function compareByScoreDescending(left: ScoredCandidate, right: ScoredCandidate): number {
  if (left.score !== right.score) {
    return right.score - left.score;
  }

  return left.candidate.id.localeCompare(right.candidate.id);
}

function emptySourceBreakdown(): Partial<Record<CandidateSourceType, { count: number; tokens: number }>> {
  return {
    memory: { count: 0, tokens: 0 },
    graph: { count: 0, tokens: 0 },
    session: { count: 0, tokens: 0 },
    convention: { count: 0, tokens: 0 },
    custom: { count: 0, tokens: 0 }
  };
}

export function buildPackMetadata(
  selected: ScoredCandidate[],
  packResult: PackResult,
  scopeUsed: MemoryScope,
  taskTypeUsed: TaskType,
  retrievalLatencyMs: number,
  tokenBudget?: number
): PackMetadata {
  const sourceBreakdown = emptySourceBreakdown();
  let scoreTotal = 0;

  for (const entry of selected) {
    const current = sourceBreakdown[entry.candidate.sourceType] ?? { count: 0, tokens: 0 };
    current.count += 1;
    current.tokens += entry.candidate.tokenCount;
    sourceBreakdown[entry.candidate.sourceType] = current;
    scoreTotal += entry.score;
  }

  return {
    totalTokens: packResult.totalTokens,
    sourceBreakdown,
    topScore: selected[0]?.score ?? 0,
    meanScore: selected.length === 0 ? 0 : scoreTotal / selected.length,
    diversityScore: packResult.diversityScore,
    scopeUsed,
    taskTypeUsed,
    retrievalLatencyMs,
    tokenBudget
  };
}

function reorderItems(items: ScoredCandidate[]): ScoredCandidate[] {
  const sorted = [...items].sort(compareByScoreDescending);
  if (sorted.length <= 3) {
    return sorted;
  }

  const anchor = sorted.slice(0, 1);
  const topCritical = sorted.slice(1, 3);
  const remainder = sorted.slice(3);
  const lowest = [...remainder].sort((left, right) => {
    if (left.score !== right.score) {
      return left.score - right.score;
    }

    return left.candidate.id.localeCompare(right.candidate.id);
  });
  const lowCount = Math.ceil(remainder.length / 2);
  const middle = lowest.slice(0, lowCount);
  const tailIds = new Set(middle.map((entry) => entry.candidate.id));
  const tail = remainder.filter((entry) => !tailIds.has(entry.candidate.id));

  return [...anchor, ...topCritical, ...middle, ...tail];
}

export class PositionOrderer {
  public order(items: ScoredCandidate[]): ScoredCandidate[];
  public order(
    packResult: PackResult,
    metadata: Pick<PackMetadata, 'scopeUsed' | 'taskTypeUsed' | 'retrievalLatencyMs' | 'tokenBudget'>
  ): OrderedPack;
  public order(
    input: PackResult | ScoredCandidate[],
    metadata?: Pick<PackMetadata, 'scopeUsed' | 'taskTypeUsed' | 'retrievalLatencyMs' | 'tokenBudget'>
  ): OrderedPack | ScoredCandidate[] {
    if (Array.isArray(input)) {
      return reorderItems(input);
    }

    if (!metadata) {
      throw new Error('Metadata is required when ordering a PackResult.');
    }

    const orderedItems = reorderItems(input.selected);
    const packMetadata = buildPackMetadata(
      orderedItems,
      input,
      metadata.scopeUsed,
      metadata.taskTypeUsed,
      metadata.retrievalLatencyMs,
      metadata.tokenBudget
    );

    return {
      items: orderedItems,
      metadata: packMetadata,
      traceId: '',
      footer: buildPassiveFooter(packMetadata),
      contextText: ''
    };
  }
}

export class LostInTheMiddleSafeOrderer extends PositionOrderer {}
