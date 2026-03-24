import type { MemoryChunk, MemoryScope } from '../core/types.js';
import type { SessionActionRecord } from '../pipeline/session-log.js';

export type TimelineKind =
  | 'session-action'
  | 'trace'
  | 'ingestion'
  | 'compression'
  | 'archive'
  | 'rebalance';

export type TimelineEntry = {
  id: string;
  kind: TimelineKind;
  timestamp: string;
  title: string;
  detail: string;
  traceId?: string;
  tone?: 'neutral' | 'accent' | 'warning';
};

export type TimelineSummary = {
  totalEntries: number;
  sessionActionCount: number;
  traceCount: number;
  ingestionCount: number;
  compressionCount: number;
  archiveCount: number;
  rebalanceCount: number;
  latestTimestamp: string | null;
  visibleEntries: number;
};

export type TimelinePayload = {
  generatedAt: string;
  summary: TimelineSummary;
  entries: TimelineEntry[];
};

export type TimelineBuilderOptions = {
  scope?: MemoryScope;
  limit?: number;
  sessionActionLimit?: number;
  traceLimit?: number;
  activeChunkLimit?: number;
  archivedLimit?: number;
};

export type TimelineRuntime = {
  listSessionActions(scope?: MemoryScope, limit?: number): SessionActionRecord[];
  listActiveChunks(scope?: MemoryScope): MemoryChunk[];
  inspect(request: { view: 'traces' | 'archived'; limit?: number }): Promise<{ data: Record<string, unknown> }>;
};

function clampLimit(value: number | undefined, fallback: number, max = 100): number {
  if (!Number.isFinite(value ?? fallback)) {
    return fallback;
  }

  return Math.max(1, Math.min(max, Math.floor(value ?? fallback)));
}

function compareTimelineEntries(left: TimelineEntry, right: TimelineEntry): number {
  const leftTime = Date.parse(left.timestamp);
  const rightTime = Date.parse(right.timestamp);

  if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
    return leftTime - rightTime;
  }

  if (left.timestamp !== right.timestamp) {
    return left.timestamp.localeCompare(right.timestamp);
  }

  if (left.kind !== right.kind) {
    return left.kind.localeCompare(right.kind);
  }

  return left.id.localeCompare(right.id);
}

function shorten(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }

  return `${trimmed.slice(0, Math.max(0, maxLength - 1))}...`;
}

function formatFiles(files: string[]): string {
  if (files.length === 0) {
    return 'no files recorded';
  }

  return files.join(', ');
}

function buildSessionActionEntry(action: SessionActionRecord): TimelineEntry {
  const files = formatFiles(action.files);
  const topic = action.topic ?? 'session activity';
  const outcome = action.outcome ?? 'recorded';

  return {
    id: `session:${action.id}`,
    kind: 'session-action',
    timestamp: action.createdAt,
    title: `${action.actionType} ${topic}`,
    detail: `${outcome} · ${files}`,
    tone: action.actionType === 'decision' ? 'accent' : 'neutral'
  };
}

function buildTraceEntry(trace: Record<string, unknown>): TimelineEntry | null {
  const traceId = typeof trace.traceId === 'string' ? trace.traceId : null;
  const timestamp = typeof trace.timestamp === 'string' ? trace.timestamp : null;
  if (!traceId || !timestamp) {
    return null;
  }

  const query = typeof trace.query === 'string' ? trace.query : 'Untitled query';
  const taskType = typeof trace.taskType === 'string' ? trace.taskType : 'general';
  const totalTokens = Number(trace.totalTokens) || 0;
  const feedback = trace.feedback && typeof trace.feedback === 'object' ? trace.feedback as Record<string, unknown> : null;
  const outcome = typeof feedback?.outcome === 'string' ? feedback.outcome : 'pending';

  return {
    id: `trace:${traceId}`,
    kind: 'trace',
    timestamp,
    traceId,
    title: `Packed ${taskType}`,
    detail: `${shorten(query, 96)} · ${Math.round(totalTokens)} tokens · ${outcome}`,
    tone: outcome === 'miss' ? 'warning' : 'neutral'
  };
}

function buildIngestionEntry(chunk: MemoryChunk): TimelineEntry {
  return {
    id: `ingest:${chunk.id}`,
    kind: 'ingestion',
    timestamp: chunk.createdAt,
    title: `Ingested ${chunk.topic}`,
    detail: `${chunk.memoryType} · ${chunk.sourceIngester}`
  };
}

function buildCompressionEntry(chunk: MemoryChunk): TimelineEntry | null {
  if (chunk.compressedAt === null) {
    return null;
  }

  return {
    id: `compress:${chunk.id}`,
    kind: 'compression',
    timestamp: chunk.compressedAt,
    title: `Compressed ${chunk.topic}`,
    detail: `${chunk.compressionStatus} · ${Math.max(0, chunk.compressedCharCount ?? 0)} chars`,
    tone: chunk.compressionStatus === 'failed' ? 'warning' : 'accent'
  };
}

function buildArchiveEntry(chunk: Record<string, unknown>): TimelineEntry | null {
  const id = typeof chunk.id === 'string' ? chunk.id : null;
  const archivedAt = typeof chunk.archivedAt === 'string' ? chunk.archivedAt : null;
  if (!id || !archivedAt) {
    return null;
  }

  const topic = typeof chunk.topic === 'string' ? chunk.topic : 'memory chunk';
  const archiveReason = typeof chunk.archiveReason === 'string' ? chunk.archiveReason : 'archived';

  return {
    id: `archive:${id}`,
    kind: 'archive',
    timestamp: archivedAt,
    title: `Archived ${topic}`,
    detail: archiveReason,
    tone: 'warning'
  };
}

function buildRebalanceEntry(archivedEntries: TimelineEntry[]): TimelineEntry | null {
  if (archivedEntries.length === 0) {
    return null;
  }

  const firstArchived = archivedEntries[0];
  if (firstArchived === undefined) {
    return null;
  }

  const latestArchived = archivedEntries.slice(1).reduce((latest, entry) => {
    const latestTime = Date.parse(latest.timestamp);
    const entryTime = Date.parse(entry.timestamp);
    return Number.isFinite(entryTime) && (!Number.isFinite(latestTime) || entryTime > latestTime) ? entry : latest;
  }, firstArchived);

  return {
    id: `rebalance:${latestArchived.id}`,
    kind: 'rebalance',
    timestamp: latestArchived.timestamp,
    title: 'Rebalanced memory',
    detail: 'Archive policy moved stale zero-access chunks out of active memory.',
    tone: 'accent'
  };
}

export function sortTimelineEntries(entries: TimelineEntry[]): TimelineEntry[] {
  return [...entries].sort(compareTimelineEntries);
}

export async function buildTimelinePayload(
  runtime: TimelineRuntime,
  options: TimelineBuilderOptions = {}
): Promise<TimelinePayload> {
  const sessionActionLimit = clampLimit(options.sessionActionLimit, 20, 100);
  const traceLimit = clampLimit(options.traceLimit, 20, 100);
  const activeChunkLimit = clampLimit(options.activeChunkLimit, 30, 100);
  const archivedLimit = clampLimit(options.archivedLimit, 15, 100);
  const scope = options.scope;
  const [traceResult, archivedResult] = await Promise.all([
    runtime.inspect({ view: 'traces', limit: traceLimit }),
    runtime.inspect({ view: 'archived', limit: archivedLimit })
  ]);

  const sessionActions = runtime.listSessionActions(scope, sessionActionLimit);
  const activeChunks = runtime.listActiveChunks(scope)
    .slice()
    .sort((left, right) => {
      const leftTime = Date.parse(left.createdAt);
      const rightTime = Date.parse(right.createdAt);
      if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
        return rightTime - leftTime;
      }

      return left.id.localeCompare(right.id);
    })
    .slice(0, activeChunkLimit);

  const traceObjects = Array.isArray(traceResult.data.traces)
    ? traceResult.data.traces.filter((trace): trace is Record<string, unknown> => trace !== null && typeof trace === 'object')
    : [];

  const archivedItems = Array.isArray(archivedResult.data.items)
    ? archivedResult.data.items.filter((item): item is Record<string, unknown> => item !== null && typeof item === 'object')
    : [];
  const archivedEntries = archivedItems
    .map(buildArchiveEntry)
    .filter((entry): entry is TimelineEntry => entry !== null);

  const entries: TimelineEntry[] = [
    ...sessionActions.map(buildSessionActionEntry),
    ...traceObjects.map(buildTraceEntry).filter((entry): entry is TimelineEntry => entry !== null),
    ...activeChunks.map(buildIngestionEntry),
    ...activeChunks.map(buildCompressionEntry).filter((entry): entry is TimelineEntry => entry !== null),
    ...archivedEntries
  ];

  const rebalanceEntry = buildRebalanceEntry(archivedEntries);

  if (rebalanceEntry) {
    entries.push(rebalanceEntry);
  }

  const sortedEntries = sortTimelineEntries(entries);
  const limit = clampLimit(options.limit, 40, 100);
  const visibleEntries = sortedEntries.slice(Math.max(0, sortedEntries.length - limit));
  const latestEntry = sortedEntries[sortedEntries.length - 1] ?? null;

  return {
    generatedAt: new Date().toISOString(),
    summary: {
      totalEntries: sortedEntries.length,
      sessionActionCount: sessionActions.length,
      traceCount: traceObjects.length,
      ingestionCount: activeChunks.length,
      compressionCount: activeChunks.filter((chunk) => chunk.compressedAt !== null).length,
      archiveCount: archivedItems.length,
      rebalanceCount: rebalanceEntry ? 1 : 0,
      latestTimestamp: latestEntry?.timestamp ?? null,
      visibleEntries: visibleEntries.length
    },
    entries: visibleEntries
  };
}
