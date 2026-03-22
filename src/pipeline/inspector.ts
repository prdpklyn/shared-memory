import type { ArchivedMemoryChunk } from '../core/types.js';
import type { GraphStore } from '../graph/graph-store.js';
import { AdaptiveScorer, __internal as scorerInternal } from './scorer.js';
import type { SqliteTraceLogger } from './trace-logger.js';
import type { ConventionIngester } from './conventions/convention-ingester.js';
import type { AssemblyInspectionSnapshot } from './context-assembler.js';
import type { DroppedCandidateDecision } from './types.js';
import { TASK_TYPES, type ScoredCandidate } from './types.js';

export const INSPECT_VIEWS = ['summary', 'candidates', 'pack', 'traces', 'weights', 'graph', 'conventions', 'archived'] as const;
export type InspectView = (typeof INSPECT_VIEWS)[number];

export type InspectRequest = {
  view: InspectView;
  traceId?: string;
  limit?: number;
};

export type InspectResult = {
  view: InspectView;
  data: Record<string, unknown>;
};

type ContextInspectorOptions = {
  getRuntimeStats: () => Record<string, unknown>;
  scorer: AdaptiveScorer;
  traceLogger: SqliteTraceLogger;
  graphStore: GraphStore;
  conventionIngester: ConventionIngester;
  countArchived: () => number;
  listArchived: (limit: number) => ArchivedMemoryChunk[];
  ensureProjectHydrated?: () => Promise<void>;
};

function clampLimit(limit: number | undefined, fallback: number, max = 100): number {
  if (!Number.isFinite(limit ?? fallback)) {
    return fallback;
  }

  return Math.max(1, Math.min(max, Math.floor(limit ?? fallback)));
}

function summarizeSignals(candidate: ScoredCandidate['candidate']['signals']): string {
  const ranked = [
    ['semantic', candidate.semanticSimilarity] as [string, number],
    ['session', candidate.sessionRecency] as [string, number],
    ['graph', candidate.graphRank] as [string, number],
    ['decision', candidate.decisionValue] as [string, number],
    ['decay', candidate.decayScore] as [string, number]
  ]
    .sort((left, right) => right[1] - left[1])
    .filter((entry) => entry[1] > 0)
    .slice(0, 2)
    .map(([label, value]) => `${label}=${value.toFixed(2)}`);

  return ranked.length > 0 ? ranked.join(', ') : 'score driven by source defaults';
}

function buildCandidateSummary(
  entry: ScoredCandidate,
  selectionIndex: number | null,
  dropDecision?: DroppedCandidateDecision
): Record<string, unknown> {
  return {
    id: entry.candidate.id,
    sourceType: entry.candidate.sourceType,
    score: entry.score,
    utilityPerToken: entry.utilityPerToken,
    tokenCount: entry.candidate.tokenCount,
    scope: entry.candidate.scope,
    selected: selectionIndex !== null,
    selectedPosition: selectionIndex === null ? null : selectionIndex + 1,
    reason: summarizeSignals(entry.candidate.signals),
    selectionReasonCode: selectionIndex !== null ? 'selected' : (dropDecision?.reason ?? 'unknown'),
    selectionReason: selectionIndex !== null
      ? 'Selected after utility-per-token ranking, source-cap checks, and diversity checks.'
      : (dropDecision?.detail ?? 'Candidate was not selected in the final pack.'),
    remainingBudget: dropDecision?.remainingBudget ?? null,
    sourceCap: dropDecision?.sourceCap ?? null,
    overlapPenalty: dropDecision?.overlapPenalty ?? null,
    marginalGain: dropDecision?.marginalGain ?? null,
    contentPreview: entry.candidate.content.slice(0, 500),
    signals: entry.candidate.signals,
    provenance: entry.candidate.provenance
  };
}

export class ContextInspector {
  private readonly getRuntimeStats: () => Record<string, unknown>;
  private readonly scorer: AdaptiveScorer;
  private readonly traceLogger: SqliteTraceLogger;
  private readonly graphStore: GraphStore;
  private readonly conventionIngester: ConventionIngester;
  private readonly countArchived: () => number;
  private readonly listArchived: (limit: number) => ArchivedMemoryChunk[];
  private readonly ensureProjectHydrated?: () => Promise<void>;

  private lastSnapshot: AssemblyInspectionSnapshot | null = null;
  private readonly snapshots = new Map<string, AssemblyInspectionSnapshot>();
  private readonly snapshotOrder: string[] = [];

  public constructor(options: ContextInspectorOptions) {
    this.getRuntimeStats = options.getRuntimeStats;
    this.scorer = options.scorer;
    this.traceLogger = options.traceLogger;
    this.graphStore = options.graphStore;
    this.conventionIngester = options.conventionIngester;
    this.countArchived = options.countArchived;
    this.listArchived = options.listArchived;
    this.ensureProjectHydrated = options.ensureProjectHydrated;
  }

  public recordAssembly(snapshot: AssemblyInspectionSnapshot): void {
    this.lastSnapshot = snapshot;
    this.snapshots.set(snapshot.orderedPack.traceId, snapshot);
    this.snapshotOrder.unshift(snapshot.orderedPack.traceId);
    if (this.snapshotOrder.length > 25) {
      const removed = this.snapshotOrder.pop();
      if (removed) {
        this.snapshots.delete(removed);
      }
    }
  }

  public async inspect(request: InspectRequest): Promise<InspectResult> {
    switch (request.view) {
      case 'summary':
        return {
          view: request.view,
          data: this.inspectSummary()
        };
      case 'candidates':
        return {
          view: request.view,
          data: this.inspectCandidates(request)
        };
      case 'pack':
        return {
          view: request.view,
          data: this.inspectPack(request)
        };
      case 'traces':
        return {
          view: request.view,
          data: this.inspectTraces(request)
        };
      case 'weights':
        return {
          view: request.view,
          data: this.inspectWeights()
        };
      case 'graph':
        return {
          view: request.view,
          data: await this.inspectGraph(request)
        };
      case 'conventions':
        return {
          view: request.view,
          data: await this.inspectConventions(request)
        };
      case 'archived':
        return {
          view: request.view,
          data: this.inspectArchived(request)
        };
    }
  }

  private inspectSummary(): Record<string, unknown> {
    const lastTrace = this.traceLogger.getLast();

    return {
      stats: this.getRuntimeStats(),
      lastTraceId: this.lastSnapshot?.orderedPack.traceId ?? lastTrace?.traceId ?? null,
      lastQuery: this.lastSnapshot?.request.query ?? lastTrace?.query ?? null,
      snapshotHistoryCount: this.snapshotOrder.length,
      recentInspectableTraces: this.snapshotOrder.slice(0, 5),
      archivedCount: this.countArchived(),
      availableViews: INSPECT_VIEWS,
      weightProfile: this.buildWeightProfiles()
    };
  }

  private inspectCandidates(request: InspectRequest): Record<string, unknown> {
    const snapshot = this.resolveSnapshot(request.traceId);
    if (!snapshot) {
      return {
        found: false,
        message: 'No recorded context assembly matches the requested trace.',
        items: []
      };
    }

    const orderedIds = snapshot.orderedPack.items.map((item) => item.candidate.id);
    const dropById = new Map(snapshot.packResult.dropped.map((decision) => [decision.candidateId, decision]));
    const limit = clampLimit(request.limit, 25);
    const items = snapshot.scoredCandidates
      .slice(0, limit)
      .map((entry) => {
        const orderedIndex = orderedIds.indexOf(entry.candidate.id);
        return buildCandidateSummary(
          entry,
          orderedIndex >= 0 ? orderedIndex : null,
          dropById.get(entry.candidate.id)
        );
      });

    return {
      found: true,
      traceId: snapshot.orderedPack.traceId,
      query: snapshot.request.query,
      taskType: snapshot.request.taskType,
      totalCandidates: snapshot.scoredCandidates.length,
      droppedCount: snapshot.packResult.dropped.length,
      items,
      itemsTruncated: snapshot.scoredCandidates.length > limit
    };
  }

  private inspectPack(request: InspectRequest): Record<string, unknown> {
    const snapshot = this.resolveSnapshot(request.traceId);
    if (!snapshot) {
      return {
        found: false,
        message: 'No recorded context pack matches the requested trace.',
        items: []
      };
    }

    const limit = clampLimit(request.limit, 25);
    const items = snapshot.orderedPack.items
      .slice(0, limit)
      .map((entry, index) => ({
        position: index + 1,
        ...buildCandidateSummary(entry, index)
      }));
    const droppedByReason = Object.fromEntries(
      snapshot.packResult.dropped.reduce<Map<string, number>>((counts, decision) => {
        counts.set(decision.reason, (counts.get(decision.reason) ?? 0) + 1);
        return counts;
      }, new Map())
    );

    return {
      found: true,
      traceId: snapshot.orderedPack.traceId,
      query: snapshot.request.query,
      metadata: snapshot.orderedPack.metadata,
      footer: snapshot.orderedPack.footer,
      contextText: snapshot.orderedPack.contextText,
      itemCount: snapshot.orderedPack.items.length,
      droppedCount: snapshot.packResult.dropped.length,
      droppedByReason,
      droppedItems: snapshot.packResult.dropped.slice(0, limit),
      droppedItemsTruncated: snapshot.packResult.dropped.length > limit,
      items,
      itemsTruncated: snapshot.orderedPack.items.length > limit
    };
  }

  private inspectTraces(request: InspectRequest): Record<string, unknown> {
    const limit = clampLimit(request.limit, 10, 50);
    const recent = this.traceLogger.getRecent(limit);
    const traces = request.traceId
      ? recent.filter((entry) => entry.traceId === request.traceId)
      : recent;

    return {
      traceCount: traces.length,
      traces: traces.map((entry) => ({
        ...entry,
        hasSnapshot: this.snapshots.has(entry.traceId)
      }))
    };
  }

  private inspectWeights(): Record<string, unknown> {
    const profiles = this.buildWeightProfiles();
    const driftFromDefaults = Object.fromEntries(
      TASK_TYPES.map((taskType) => {
        const current = this.scorer.getWeights(taskType);
        const defaults = scorerInternal.DEFAULT_TASK_TYPE_PROFILES[taskType];

        return [
          taskType,
          {
            semanticSimilarity: current.semanticSimilarity - defaults.semanticSimilarity,
            decayScore: current.decayScore - defaults.decayScore,
            sessionRecency: current.sessionRecency - defaults.sessionRecency,
            graphRank: current.graphRank - defaults.graphRank,
            decisionValue: current.decisionValue - defaults.decisionValue
          }
        ];
      })
    );

    return {
      profiles,
      driftFromDefaults
    };
  }

  private async inspectGraph(request: InspectRequest): Promise<Record<string, unknown>> {
    await this.ensureProjectHydrated?.();

    const limit = clampLimit(request.limit, 10, 50);
    const nodes = this.graphStore.listFileNodes()
      .sort((left, right) => {
        if (left.graphRank === right.graphRank) {
          return left.filePath.localeCompare(right.filePath);
        }

        return right.graphRank - left.graphRank;
      });

    const topFiles = nodes.slice(0, limit).map((node) => ({
      filePath: node.filePath,
      language: node.language,
      graphRank: node.graphRank,
      symbols: node.symbols,
      neighbors: this.graphStore.listConnectedFilePaths(node.filePath, 5)
    }));

    return {
      nodeCount: this.graphStore.countNodes(),
      edgeCount: this.graphStore.countEdges(),
      topFiles,
      topFilesTruncated: nodes.length > limit
    };
  }

  private async inspectConventions(request: InspectRequest): Promise<Record<string, unknown>> {
    await this.ensureProjectHydrated?.();

    const result = await this.conventionIngester.collectWithSummary();
    const limit = clampLimit(request.limit, 25, 100);
    const chunks = result.chunks.slice(0, limit).map((chunk) => ({
      id: chunk.id,
      filePath: chunk.filePath,
      format: chunk.format,
      kind: chunk.kind,
      priority: chunk.priority,
      title: chunk.title,
      sourceFiles: chunk.sourceFiles,
      contentPreview: chunk.content.slice(0, 500)
    }));

    return {
      summary: {
        fileCount: result.fileCount,
        chunkCount: result.chunkCount,
        lastCollectedAt: result.lastCollectedAt,
        changed: result.changed
      },
      chunks,
      chunksTruncated: result.chunks.length > limit
    };
  }

  private inspectArchived(request: InspectRequest): Record<string, unknown> {
    const limit = clampLimit(request.limit, 25, 100);
    const archived = this.listArchived(limit);

    return {
      archivedCount: this.countArchived(),
      items: archived.map((chunk) => ({
        id: chunk.id,
        memoryType: chunk.memoryType,
        tier: chunk.tier,
        scope: chunk.scope,
        topic: chunk.topic,
        decayScore: chunk.decayScore,
        accessCount: chunk.accessCount,
        createdAt: chunk.createdAt,
        lastAccessedAt: chunk.lastAccessedAt,
        archivedAt: chunk.archivedAt,
        archiveReason: chunk.archiveReason,
        contentPreview: chunk.content.slice(0, 500),
        metadata: chunk.metadata
      })),
      itemsTruncated: this.countArchived() > limit
    };
  }

  private resolveSnapshot(traceId: string | undefined): AssemblyInspectionSnapshot | null {
    if (traceId === undefined) {
      return this.lastSnapshot;
    }

    return this.snapshots.get(traceId) ?? null;
  }

  private buildWeightProfiles(): Record<string, Record<string, number>> {
    return Object.fromEntries(
      TASK_TYPES.map((taskType) => {
        const weights = this.scorer.getWeights(taskType);
        return [
          taskType,
          {
            semanticSimilarity: weights.semanticSimilarity,
            decayScore: weights.decayScore,
            sessionRecency: weights.sessionRecency,
            graphRank: weights.graphRank,
            decisionValue: weights.decisionValue
          }
        ];
      })
    );
  }
}
