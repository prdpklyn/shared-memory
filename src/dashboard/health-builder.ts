import type { MemoryChunk, MemoryScope } from '../core/types.js';

type RuntimeStatsLike = {
  projectId: string;
  totalChunks: number;
  pendingCompression?: number;
  archivedChunkCount?: number;
  graphNodeCount?: number;
  graphEdgeCount?: number;
  hydration?: {
    mode: 'idle' | 'cold' | 'warm';
    lastHydratedAt: string | null;
    graph: {
      indexedFileCount: number;
      edgeCount: number;
      lastIndexedAt: string | null;
      changed: boolean;
    };
    conventions: {
      fileCount: number;
      chunkCount: number;
      lastCollectedAt: string | null;
      changed: boolean;
    };
    warmedEmbeddingCount: number;
    recentSessionActionCount: number;
  };
};

export type MemoryHealthRuntime = {
  getStats(): RuntimeStatsLike;
  listActiveChunks(scope?: MemoryScope): MemoryChunk[];
};

export type FreshnessBand = 'fresh' | 'warm' | 'watch' | 'stale';

export type ChunkHealthLabel = {
  freshnessBand: FreshnessBand;
  freshnessLabel: string;
  compressionLabel: string;
  qualityLabel: string;
};

export type HealthChunkSummary = {
  id: string;
  topic: string;
  cluster: MemoryChunk['cluster'];
  memoryType: MemoryChunk['memoryType'];
  scope: MemoryChunk['scope'];
  accessCount: number;
  decayScore: number;
  pinned: boolean;
  lastAccessedAt: string | null;
  createdAt: string;
  updatedAt: string;
  compressionStatus: MemoryChunk['compressionStatus'];
  compressionRetries: number;
  freshnessBand: FreshnessBand;
  freshnessLabel: string;
  compressionLabel: string;
  qualityLabel: string;
  freshnessScore: number;
  contentPreview: string;
  actionHints: string[];
};

export type MemoryHealthReport = {
  generatedAt: string;
  projectId: string;
  stats: RuntimeStatsLike;
  freshness: {
    total: number;
    fresh: number;
    warm: number;
    watch: number;
    stale: number;
    averageDecayScore: number;
    labels: {
      fresh: string;
      warm: string;
      watch: string;
      stale: string;
    };
  };
  compression: {
    total: number;
    pending: number;
    complete: number;
    retryWait: number;
    failed: number;
  };
  graph: {
    nodeCount: number;
    edgeCount: number;
    indexedFileCount: number;
    lastIndexedAt: string | null;
    changed: boolean;
    freshnessLabel: string;
  };
  flaggedItems: HealthChunkSummary[];
  chunks: HealthChunkSummary[];
};

const FRESHNESS_BANDS: Record<FreshnessBand, { min: number; label: string }> = {
  fresh: { min: 0.8, label: 'fresh' },
  warm: { min: 0.55, label: 'warm' },
  watch: { min: 0.25, label: 'watch' },
  stale: { min: 0, label: 'stale' }
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.min(1, value));
}

export function bucketFreshness(decayScore: number): FreshnessBand {
  const score = clamp01(decayScore);
  if (score >= FRESHNESS_BANDS.fresh.min) {
    return 'fresh';
  }

  if (score >= FRESHNESS_BANDS.warm.min) {
    return 'warm';
  }

  if (score >= FRESHNESS_BANDS.watch.min) {
    return 'watch';
  }

  return 'stale';
}

export function labelFreshness(decayScore: number): string {
  const band = bucketFreshness(decayScore);
  const score = clamp01(decayScore);

  switch (band) {
    case 'fresh':
      return `fresh (${Math.round(score * 100)}%)`;
    case 'warm':
      return `warm (${Math.round(score * 100)}%)`;
    case 'watch':
      return `watch (${Math.round(score * 100)}%)`;
    case 'stale':
      return `stale (${Math.round(score * 100)}%)`;
  }
}

export function labelCompressionStatus(chunk: MemoryChunk): string {
  if (chunk.pinned) {
    return 'anchored';
  }

  switch (chunk.compressionStatus) {
    case 'complete':
      return 'ready';
    case 'compressing':
      return 'compressing';
    case 'pending':
      return 'pending';
    case 'retry_wait':
      return 'retrying';
    case 'failed':
      return 'needs repair';
  }
}

export function labelQuality(chunk: MemoryChunk): string {
  const freshness = bucketFreshness(chunk.decayScore);
  const compression = labelCompressionStatus(chunk);

  if (chunk.pinned) {
    return `${freshness} + anchored`;
  }

  return `${freshness} + ${compression}`;
}

function sortStaleItems(left: HealthChunkSummary, right: HealthChunkSummary): number {
  if (left.freshnessScore !== right.freshnessScore) {
    return left.freshnessScore - right.freshnessScore;
  }

  if (left.accessCount !== right.accessCount) {
    return left.accessCount - right.accessCount;
  }

  return left.topic.localeCompare(right.topic);
}

function summarizeChunk(chunk: MemoryChunk): HealthChunkSummary {
  const freshnessBand = bucketFreshness(chunk.decayScore);
  const freshnessLabel = labelFreshness(chunk.decayScore);
  const compressionLabel = labelCompressionStatus(chunk);
  const qualityLabel = labelQuality(chunk);
  const freshnessScore = clamp01(chunk.decayScore);

  const actionHints = chunk.pinned
    ? ['refresh']
    : chunk.compressionStatus === 'failed' || freshnessBand === 'stale'
      ? ['pin', 'archive', 'refresh']
      : freshnessBand === 'watch'
        ? ['pin', 'refresh']
        : ['refresh'];

  return {
    id: chunk.id,
    topic: chunk.topic,
    cluster: chunk.cluster,
    memoryType: chunk.memoryType,
    scope: chunk.scope,
    accessCount: chunk.accessCount,
    decayScore: chunk.decayScore,
    pinned: chunk.pinned,
    lastAccessedAt: chunk.lastAccessedAt,
    createdAt: chunk.createdAt,
    updatedAt: chunk.updatedAt,
    compressionStatus: chunk.compressionStatus,
    compressionRetries: chunk.compressionRetries,
    freshnessBand,
    freshnessLabel,
    compressionLabel,
    qualityLabel,
    freshnessScore,
    contentPreview: chunk.content.slice(0, 240),
    actionHints
  };
}

function countByBand(summaries: HealthChunkSummary[]): Record<FreshnessBand, number> {
  return summaries.reduce(
    (counts, summary) => {
      counts[summary.freshnessBand] += 1;
      return counts;
    },
    {
      fresh: 0,
      warm: 0,
      watch: 0,
      stale: 0
    }
  );
}

function countByCompression(summaries: HealthChunkSummary[]): MemoryHealthReport['compression'] {
  return summaries.reduce(
    (counts, summary) => {
      switch (summary.compressionStatus) {
        case 'pending':
          counts.pending += 1;
          break;
        case 'complete':
          counts.complete += 1;
          break;
        case 'retry_wait':
          counts.retryWait += 1;
          break;
        case 'failed':
          counts.failed += 1;
          break;
        case 'compressing':
          counts.pending += 1;
          break;
      }

      counts.total += 1;
      return counts;
    },
    {
      total: 0,
      pending: 0,
      complete: 0,
      retryWait: 0,
      failed: 0
    }
  );
}

function labelGraphFreshness(stats: RuntimeStatsLike): string {
  const hydration = stats.hydration;
  if (!hydration) {
    return 'unknown';
  }

  if (hydration.mode === 'idle') {
    return 'cold';
  }

  if (hydration.graph.changed) {
    return 'watch';
  }

  return hydration.mode === 'warm' ? 'fresh' : 'warm';
}

export async function buildMemoryHealthReport(
  runtime: MemoryHealthRuntime,
  scope?: MemoryScope
): Promise<MemoryHealthReport> {
  const stats = runtime.getStats();
  const chunks = runtime.listActiveChunks(scope).map(summarizeChunk);
  const freshnessCounts = countByBand(chunks);
  const averageDecayScore = chunks.length === 0
    ? 0
    : chunks.reduce((sum, chunk) => sum + chunk.decayScore, 0) / chunks.length;
  const compression = countByCompression(chunks);
  const graph = stats.hydration?.graph;

  const flaggedItems = chunks
    .filter((chunk) => {
      if (chunk.pinned) {
        return false;
      }

      return chunk.freshnessBand === 'stale'
        || (chunk.freshnessBand === 'watch' && chunk.accessCount <= 1)
        || (chunk.compressionStatus === 'failed' && chunk.accessCount <= 2);
    })
    .sort(sortStaleItems)
    .slice(0, 12);

  return {
    generatedAt: new Date().toISOString(),
    projectId: stats.projectId,
    stats,
    freshness: {
      total: chunks.length,
      fresh: freshnessCounts.fresh,
      warm: freshnessCounts.warm,
      watch: freshnessCounts.watch,
      stale: freshnessCounts.stale,
      averageDecayScore,
      labels: {
        fresh: FRESHNESS_BANDS.fresh.label,
        warm: FRESHNESS_BANDS.warm.label,
        watch: FRESHNESS_BANDS.watch.label,
        stale: FRESHNESS_BANDS.stale.label
      }
    },
    compression,
    graph: {
      nodeCount: stats.graphNodeCount ?? graph?.indexedFileCount ?? 0,
      edgeCount: stats.graphEdgeCount ?? graph?.edgeCount ?? 0,
      indexedFileCount: graph?.indexedFileCount ?? stats.graphNodeCount ?? 0,
      lastIndexedAt: graph?.lastIndexedAt ?? null,
      changed: graph?.changed ?? false,
      freshnessLabel: labelGraphFreshness(stats)
    },
    flaggedItems,
    chunks
  };
}
