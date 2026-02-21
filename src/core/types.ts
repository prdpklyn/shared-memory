export const MEMORY_TYPES = ['profile', 'project', 'conversation', 'knowledge'] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];

export const TIERS = [0, 1, 2] as const;
export type Tier = (typeof TIERS)[number];

export const COMPRESSION_STATUSES = ['pending', 'compressing', 'complete', 'retry_wait', 'failed'] as const;
export type CompressionStatus = (typeof COMPRESSION_STATUSES)[number];

export const EMBEDDING_STATUSES = ['pending', 'complete', 'failed'] as const;
export type EmbeddingStatus = (typeof EMBEDDING_STATUSES)[number];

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

export interface MemoryChunk {
  id: string;
  memoryType: MemoryType;
  tier: Tier;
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
}

export interface RetrievalResult {
  tierZero: TierZeroIndex | null;
  tierOne: MemoryChunk[];
  tierTwo: MemoryChunk[];
  totalTokenEstimate: number;
  retrievalLatencyMs: number;
}
