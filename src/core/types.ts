export const MEMORY_TYPES = ['profile', 'project', 'conversation', 'knowledge'] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];

export const TIERS = [0, 1, 2] as const;
export type Tier = (typeof TIERS)[number];

export const COMPRESSION_STATUSES = ['pending', 'compressing', 'complete', 'retry_wait', 'failed'] as const;
export type CompressionStatus = (typeof COMPRESSION_STATUSES)[number];

export const EMBEDDING_STATUSES = ['pending', 'complete', 'failed'] as const;
export type EmbeddingStatus = (typeof EMBEDDING_STATUSES)[number];

export const ARCHIVE_REASONS = ['stale_zero_access'] as const;
export type ArchiveReason = (typeof ARCHIVE_REASONS)[number];

export const SEMANTIC_CLUSTERS = [
  'ARCHITECTURE',
  'WORKFLOWS',
  'TOOLS',
  'PATTERNS',
  'EXAMPLES',
  'REFERENCE',
  'PERSONAL',
  'PROJECTS',
  'DECISIONS'
] as const;
export type SemanticCluster = (typeof SEMANTIC_CLUSTERS)[number];

export const SCOPE_LEVELS = ['global', 'project', 'session'] as const;
export type ScopeLevel = (typeof SCOPE_LEVELS)[number];

export interface MemoryScope {
  level: ScopeLevel;
  projectId?: string;
  sessionId?: string;
}

export const MEMORY_SCOPE_VISIBILITIES = ['exact', 'visible'] as const;
export type MemoryScopeVisibility = (typeof MEMORY_SCOPE_VISIBILITIES)[number];

export interface MemoryScopeQuery {
  scope?: MemoryScope;
  visibility?: MemoryScopeVisibility;
}

function normalizeScopeId(value: string | undefined, field: 'projectId' | 'sessionId'): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const normalized = value.trim();
  if (normalized.length === 0) {
    throw new Error(`${field} must be a non-empty string when provided.`);
  }

  return normalized;
}

export function normalizeMemoryScope(scope?: MemoryScope | null): MemoryScope {
  if (scope === undefined || scope === null) {
    return { level: 'global' };
  }

  const normalized: MemoryScope = {
    level: scope.level,
    projectId: normalizeScopeId(scope.projectId, 'projectId'),
    sessionId: normalizeScopeId(scope.sessionId, 'sessionId')
  };

  if (normalized.level === 'project' && normalized.projectId === undefined) {
    throw new Error('Project scope requires projectId.');
  }

  if (normalized.level === 'session' && normalized.sessionId === undefined) {
    throw new Error('Session scope requires sessionId.');
  }

  return normalized;
}

function scopesEqual(left: MemoryScope, right: MemoryScope): boolean {
  return left.level === right.level
    && left.projectId === right.projectId
    && left.sessionId === right.sessionId;
}

export function matchesMemoryScope(chunkScope: MemoryScope, query?: MemoryScopeQuery): boolean {
  if (query?.scope === undefined) {
    return true;
  }

  const normalizedChunkScope = normalizeMemoryScope(chunkScope);
  const normalizedScope = normalizeMemoryScope(query.scope);
  const visibility = query.visibility ?? 'exact';

  if (visibility === 'exact') {
    if (normalizedScope.level === 'session' && normalizedScope.projectId === undefined) {
      return normalizedChunkScope.level === 'session'
        && normalizedChunkScope.sessionId === normalizedScope.sessionId;
    }

    return scopesEqual(normalizedChunkScope, normalizedScope);
  }

  switch (normalizedScope.level) {
    case 'global':
      return normalizedChunkScope.level === 'global';
    case 'project':
      return normalizedChunkScope.level === 'global'
        || (
          normalizedChunkScope.level === 'project'
          && normalizedChunkScope.projectId === normalizedScope.projectId
        );
    case 'session':
      return normalizedChunkScope.level === 'global'
        || (
          normalizedScope.projectId !== undefined
          && normalizedChunkScope.level === 'project'
          && normalizedChunkScope.projectId === normalizedScope.projectId
        )
        || (
          normalizedChunkScope.level === 'session'
          && normalizedChunkScope.sessionId === normalizedScope.sessionId
        );
  }
}

export interface MemoryChunk {
  id: string;
  memoryType: MemoryType;
  tier: Tier;
  pinned: boolean;
  scope: MemoryScope;
  topic: string;
  cluster: SemanticCluster;
  content: string;
  rawCharCount: number;
  compressedContent: string | null;
  compressedCharCount: number | null;
  compressionStatus: CompressionStatus;
  compressionRetries: number;
  compressionError: string | null;
  compressedAt: string | null;
  embeddingStatus: EmbeddingStatus;
  accessCount: number;
  decayScore: number;
  related: string[];
  sourceIngester: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  lastAccessedAt: string | null;
}

export interface ArchivedMemoryChunk extends MemoryChunk {
  archivedAt: string;
  archiveReason: ArchiveReason;
}

export interface TierZeroIndex {
  id: string;
  content: string;
  topics: string[];
  topicEmbeddings: Record<string, number[]>;
  tokenEstimate: number;
  updatedAt: string;
}

export interface CompressionTransition {
  from: CompressionStatus;
  to: CompressionStatus;
  guard?: (chunk: MemoryChunk) => boolean;
  action?: (chunk: MemoryChunk) => void;
}

export const VALID_TRANSITIONS: readonly CompressionTransition[] = [
  { from: 'pending', to: 'compressing' },
  { from: 'compressing', to: 'complete' },
  {
    from: 'compressing',
    to: 'retry_wait',
    guard: (chunk) => chunk.compressionRetries < 3
  },
  {
    from: 'compressing',
    to: 'failed',
    guard: (chunk) => chunk.compressionRetries >= 3
  },
  { from: 'retry_wait', to: 'pending' }
] as const;

export interface MemoryFormatterFns {
  abbreviateKeys(obj: Record<string, unknown>): Record<string, unknown>;
  serializeYAML(data: unknown): string;
  formatForStorage(data: Record<string, unknown>): string;
}

export interface TokenCounterConfig {
  model: string;
  charsPerToken: number;
  safetyMargin: number;
}

export interface TokenCounter {
  estimateTokens(text: string): number;
  fitsInBudget(text: string, budgetTokens: number): boolean;
  remainingBudget(usedChars: number, budgetTokens: number): number;
}

export const UPDATE_SEMANTICS = ['merge', 'append', 'summarize', 'immutable'] as const;
export type UpdateSemantics = (typeof UPDATE_SEMANTICS)[number];

export interface MemoryIngester<TInput = unknown, TOutput extends MemoryChunk | MemoryChunk[] = MemoryChunk> {
  memoryType: MemoryType;
  updateSemantics: UpdateSemantics;
  ingest(input: TInput): Promise<TOutput>;
}

export interface CompressionWorkerConfig {
  maxConcurrency: number;
  rateLimitPauseMs: number;
  maxRetries: number;
  staleTimeoutMs: number;
  fidelityThreshold: number;
}

export interface RetrievalScorerWeights {
  semanticSimilarity: number;
  accessDecay: number;
}

export interface RetrievalResult {
  tierZero: TierZeroIndex | null;
  tierOne: MemoryChunk[];
  tierTwo: MemoryChunk[];
  totalTokenEstimate: number;
  retrievalLatencyMs: number;
}
