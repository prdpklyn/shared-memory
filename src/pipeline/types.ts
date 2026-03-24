import type { MemoryScope } from '../core/types.js';

export const CANDIDATE_SOURCE_TYPES = ['memory', 'graph', 'session', 'convention', 'custom'] as const;
export type CandidateSourceType = (typeof CANDIDATE_SOURCE_TYPES)[number];

export const TASK_TYPES = ['bug_fix', 'architecture', 'follow_up', 'exploration', 'general'] as const;
export type TaskType = (typeof TASK_TYPES)[number];

export interface Candidate {
  id: string;
  sourceType: CandidateSourceType;
  content: string;
  tokenCount: number;
  embedding: number[] | null;
  scope: MemoryScope;
  signals: CandidateSignals;
  provenance: CandidateProvenance;
}

export interface CandidateSignals {
  semanticSimilarity: number;
  decayScore: number;
  sessionRecency: number;
  graphRank: number;
  decisionValue: number;
}

export interface CandidateProvenance {
  sourceFile?: string;
  sourceFiles?: string[];
  ingestionTime: string;
  lastAccessed?: string;
  conventionFormat?: string;
  topic?: string;
  sourceId?: string;
}

export interface SourceRequest {
  query: string;
  queryEmbedding: number[];
  scope: MemoryScope;
  tokenBudget: number;
  taskType?: TaskType;
}

export interface CandidateSource {
  readonly name: string;
  readonly sourceType: CandidateSourceType;
  generate(request: SourceRequest): Promise<Candidate[]>;
}

export interface ScorerWeights {
  semanticSimilarity: number;
  decayScore: number;
  sessionRecency: number;
  graphRank: number;
  decisionValue: number;
}

export interface ScoredCandidate {
  candidate: Candidate;
  score: number;
  utilityPerToken: number;
}

export type SourceBudgetRatios = Record<CandidateSourceType, number>;

export const PACK_DROP_REASONS = ['zero_tokens', 'budget', 'source_cap', 'diversity'] as const;
export type PackDropReason = (typeof PACK_DROP_REASONS)[number];

export interface DroppedCandidateDecision {
  candidateId: string;
  sourceType: CandidateSourceType;
  reason: PackDropReason;
  detail: string;
  tokenCount: number;
  score: number;
  utilityPerToken: number;
  remainingBudget: number;
  sourceCap?: number;
  overlapPenalty?: number;
  marginalGain?: number;
}

export interface PackResult {
  selected: ScoredCandidate[];
  dropped: DroppedCandidateDecision[];
  totalTokens: number;
  budgetUsed: number;
  droppedCount: number;
  diversityScore: number;
}

export interface PackMetadata {
  totalTokens: number;
  sourceBreakdown: Partial<Record<CandidateSourceType, { count: number; tokens: number }>>;
  topScore: number;
  meanScore: number;
  diversityScore: number;
  scopeUsed: MemoryScope;
  taskTypeUsed: TaskType;
  retrievalLatencyMs: number;
  tokenBudget?: number;
}

export interface OrderedPack {
  items: ScoredCandidate[];
  metadata: PackMetadata;
  traceId: string;
  footer: string;
  contextText: string;
}

export interface TracePackedItem {
  id: string;
  sourceType: CandidateSourceType;
  score: number;
  signals?: CandidateSignals;
  sourceFiles?: string[];
}

export const TRACE_OUTCOMES = ['success', 'partial', 'miss'] as const;
export type TraceOutcome = (typeof TRACE_OUTCOMES)[number];

export const TRACE_FEEDBACK_SOURCES = ['explicit', 'implicit'] as const;
export type TraceFeedbackSource = (typeof TRACE_FEEDBACK_SOURCES)[number];

export interface TraceFeedback {
  traceId: string;
  outcome: TraceOutcome;
  missedFiles?: string[];
  turnsToComplete?: number;
  qualitySignal?: number;
  source?: TraceFeedbackSource;
}

export interface TraceFeedbackRecord extends TraceFeedback {
  id: string;
  source: TraceFeedbackSource;
  createdAt: string;
}

export interface TraceEntry {
  traceId: string;
  sessionId: string;
  projectId?: string;
  timestamp: string;
  query: string;
  taskType: TaskType;
  packedItems: TracePackedItem[];
  packedFiles: string[];
  totalTokens: number;
  retrievalLatencyMs: number;
  feedback?: TraceFeedbackRecord | null;
}

export interface TraceLogger {
  logRetrieval(entry: TraceEntry): void;
  logFeedback(feedback: TraceFeedback): TraceFeedbackRecord;
}

export interface AssemblyRequest {
  query: string;
  tokenBudget: number;
  scope?: MemoryScope;
  taskType?: TaskType;
  dryRun?: boolean;
  diversityPenalty?: number;
  overlapThreshold?: number;
  sourceBudgetRatios?: Partial<SourceBudgetRatios>;
}
