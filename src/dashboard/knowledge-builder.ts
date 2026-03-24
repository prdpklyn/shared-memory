import type { MemoryChunk, MemoryScope } from '../core/types.js';

type RuntimeStats = {
  projectId: string;
  llmProvider?: string;
  totalChunks?: number;
  graphNodeCount?: number;
  archivedChunkCount?: number;
};

type GraphFile = {
  filePath: string;
  language?: string;
  graphRank: number;
  symbols?: string[];
  neighbors?: string[];
};

type GraphInspectOutput = {
  nodeCount?: number;
  edgeCount?: number;
  topFiles?: GraphFile[];
};

type ConventionChunk = {
  filePath: string;
  priority: 'high' | 'medium' | 'low';
  kind: string;
  title?: string;
  contentPreview?: string;
  sourceFiles?: string[];
};

type ConventionInspectOutput = {
  summary?: {
    fileCount?: number;
    chunkCount?: number;
    lastCollectedAt?: string | null;
    changed?: boolean;
  };
  chunks?: ConventionChunk[];
};

export interface KnowledgeRuntimeLike {
  getStats(): RuntimeStats;
  listActiveChunks(scope?: MemoryScope): MemoryChunk[];
  inspect(request: { view: 'graph' | 'conventions'; limit?: number }): Promise<{ data: unknown }>;
}

export type KnowledgeBriefingInput = {
  stats: RuntimeStats;
  chunks: MemoryChunk[];
  graph: GraphInspectOutput;
  conventions: ConventionInspectOutput;
  generatedAt?: string;
};

export type KnowledgeMemorySummary = {
  id: string;
  topic: string;
  preview: string;
  memoryType: string;
  scopeLabel: string;
  accessCount: number;
  decayScore: number;
};

export type KnowledgeClusterSection = {
  cluster: string;
  label: string;
  count: number;
  summary: string;
  highlights: string[];
  items: KnowledgeMemorySummary[];
};

export type KnowledgeConventionRule = {
  filePath: string;
  priority: 'high' | 'medium' | 'low';
  kind: string;
  sentence: string;
  sourceFiles: string[];
};

export type KnowledgeKeyFile = {
  filePath: string;
  language: string;
  graphRank: number;
  dependencyCount: number;
  barWidth: number;
};

export type KnowledgeBriefing = {
  generatedAt: string;
  empty: boolean;
  project: {
    projectId: string;
    provider: string;
    memoryCount: number;
    graphNodeCount: number;
    graphEdgeCount: number;
    conventionFileCount: number;
    conventionChunkCount: number;
    archivedCount: number;
  };
  clusters: KnowledgeClusterSection[];
  conventionRules: KnowledgeConventionRule[];
  keyFiles: KnowledgeKeyFile[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function previewText(value: string, maxLength = 120): string {
  const text = value.replace(/\s+/g, ' ').trim();
  if (text.length <= maxLength) {
    return text;
  }

  return `${text.slice(0, Math.max(0, maxLength - 1))}...`;
}

function splitSentences(value: string): string[] {
  return value
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function clusterLabel(cluster: string): string {
  return cluster
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function scopeLabel(scope: MemoryChunk['scope']): string {
  switch (scope.level) {
    case 'global':
      return 'global';
    case 'project':
      return scope.projectId ?? 'project';
    case 'session':
      return scope.sessionId ?? 'session';
  }
}

function buildClusterSummary(items: KnowledgeMemorySummary[]): { summary: string; highlights: string[] } {
  if (items.length === 0) {
    return {
      summary: 'No readable memories yet.',
      highlights: []
    };
  }

  const highlights = items.slice(0, 3).map((item) => `${item.topic}: ${item.preview}`);
  return {
    summary: highlights.join(' '),
    highlights: items.slice(0, 5).map((item) => item.topic)
  };
}

function sortChunks(left: MemoryChunk, right: MemoryChunk): number {
  if (left.accessCount !== right.accessCount) {
    return right.accessCount - left.accessCount;
  }

  if (left.decayScore !== right.decayScore) {
    return right.decayScore - left.decayScore;
  }

  if (left.updatedAt !== right.updatedAt) {
    return right.updatedAt.localeCompare(left.updatedAt);
  }

  return left.topic.localeCompare(right.topic);
}

function buildMemorySummary(chunk: MemoryChunk): KnowledgeMemorySummary {
  const content = chunk.compressedContent ?? chunk.content;
  const firstSentence = splitSentences(content)[0] ?? content;

  return {
    id: chunk.id,
    topic: chunk.topic,
    preview: previewText(firstSentence, 140),
    memoryType: chunk.memoryType,
    scopeLabel: scopeLabel(chunk.scope),
    accessCount: chunk.accessCount,
    decayScore: chunk.decayScore
  };
}

function normalizePriority(priority: string): 'high' | 'medium' | 'low' {
  if (priority === 'high' || priority === 'medium' || priority === 'low') {
    return priority;
  }

  return 'low';
}

function priorityWeight(priority: 'high' | 'medium' | 'low'): number {
  switch (priority) {
    case 'high':
      return 3;
    case 'medium':
      return 2;
    case 'low':
      return 1;
  }
}

function stripMarkdown(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#+\s+/gm, '')
    .replace(/^\s*[-*]\s*\[[ x]]\s*/gm, '')
    .replace(/^\s*[-*]\s+/gm, '');
}

function isNonSentenceContent(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.startsWith('```') || trimmed.startsWith('|') || trimmed.startsWith('┌') || trimmed.startsWith('└')) {
    return true;
  }

  if (/^[\s│├└┐┘┬┴┼─|+\-=[\]{}]+$/.test(trimmed)) {
    return true;
  }

  if (/^\s*\[[ x]]/i.test(trimmed)) {
    return true;
  }

  const pipeCount = (trimmed.match(/[│|]/g)?.length ?? 0);
  if (pipeCount > 3) {
    return true;
  }

  const alphaRatio = (trimmed.match(/[a-zA-Z]/g)?.length ?? 0) / Math.max(trimmed.length, 1);
  if (alphaRatio < 0.3) {
    return true;
  }

  return false;
}

function looksLikeCleanSentence(text: string): boolean {
  if (text.length < 10) {
    return false;
  }

  const alphaRatio = (text.match(/[a-zA-Z]/g)?.length ?? 0) / Math.max(text.length, 1);
  if (alphaRatio < 0.4) {
    return false;
  }

  const pipeCount = (text.match(/[│|┌└┐┘┬┴┼─]/g)?.length ?? 0);
  if (pipeCount > 2) {
    return false;
  }

  return true;
}

function extractFirstRule(text: string): string {
  const lines = text.split(/\n/).filter((line) => line.trim().length > 0);
  const sentenceLines = lines.filter((line) => !isNonSentenceContent(line));
  const cleaned = stripMarkdown(sentenceLines.join(' ')).replace(/\s+/g, ' ').trim();

  if (cleaned.length > 0 && looksLikeCleanSentence(cleaned)) {
    const sentences = splitSentences(cleaned);
    return previewText(sentences[0] ?? cleaned, 100);
  }

  return '';
}

function buildConventionSentence(chunk: ConventionChunk): string {
  const text = chunk.contentPreview ?? '';
  if (text.length === 0) {
    return chunk.title ?? chunk.kind;
  }

  const extracted = extractFirstRule(text);
  if (extracted.length > 0) {
    return extracted;
  }

  if (chunk.title && chunk.title.length > 0) {
    return chunk.title;
  }

  return chunk.kind;
}

function buildKeyFileBars(graph: GraphInspectOutput): KnowledgeKeyFile[] {
  const topFiles = Array.isArray(graph.topFiles) ? graph.topFiles : [];
  const scored = topFiles.map((file) => {
    const dependencyCount = Array.isArray(file.neighbors) ? file.neighbors.length : 0;
    const score = Math.max(0, file.graphRank) + dependencyCount * 0.08;

    return {
      filePath: file.filePath,
      language: asString(file.language, 'n/a'),
      graphRank: Math.max(0, file.graphRank),
      dependencyCount,
      score
    };
  });

  const maxScore = Math.max(...scored.map((file) => file.score), 1);

  return scored
    .sort((left, right) => {
      if (left.score !== right.score) {
        return right.score - left.score;
      }

      return left.filePath.localeCompare(right.filePath);
    })
    .map((file) => ({
      filePath: file.filePath,
      language: file.language,
      graphRank: file.graphRank,
      dependencyCount: file.dependencyCount,
      barWidth: Math.max(12, Math.round((file.score / maxScore) * 100))
    }));
}

export function buildKnowledgeBriefing(input: KnowledgeBriefingInput): KnowledgeBriefing {
  const stats = input.stats;
  const chunks = [...(input.chunks ?? [])].sort(sortChunks);
  const groupByCluster = new Map<string, MemoryChunk[]>();

  for (const chunk of chunks) {
    const current = groupByCluster.get(chunk.cluster) ?? [];
    current.push(chunk);
    groupByCluster.set(chunk.cluster, current);
  }

  const clusters = [...groupByCluster.entries()]
    .sort((left, right) => {
      if (left[1].length !== right[1].length) {
        return right[1].length - left[1].length;
      }

      return left[0].localeCompare(right[0]);
    })
    .map(([cluster, clusterChunks]) => {
      const items = clusterChunks.slice(0, 6).map(buildMemorySummary);
      const { summary, highlights } = buildClusterSummary(items);

      return {
        cluster,
        label: clusterLabel(cluster),
        count: clusterChunks.length,
        summary,
        highlights,
        items
      };
    });

  const conventionChunks = Array.isArray(input.conventions.chunks) ? input.conventions.chunks : [];
  const conventionRules = conventionChunks
    .slice()
    .sort((left, right) => {
      const weightDelta = priorityWeight(normalizePriority(right.priority)) - priorityWeight(normalizePriority(left.priority));
      if (weightDelta !== 0) {
        return weightDelta;
      }

      return left.filePath.localeCompare(right.filePath);
    })
    .map((chunk) => ({
      filePath: chunk.filePath,
      priority: normalizePriority(chunk.priority),
      kind: chunk.kind,
      sentence: buildConventionSentence(chunk),
      sourceFiles: [...(chunk.sourceFiles ?? [])]
    }))
    .filter((rule) => rule.sentence.length > 0 && rule.sentence !== rule.kind);

  const keyFiles = buildKeyFileBars(input.graph);
  const totalChunks = chunks.length;
  const graphNodeCount = Number.isFinite(input.graph.nodeCount ?? NaN) ? (input.graph.nodeCount ?? 0) : 0;
  const conventionFileCount = Number.isFinite(input.conventions.summary?.fileCount ?? NaN)
    ? (input.conventions.summary?.fileCount ?? 0)
    : 0;
  const conventionChunkCount = Number.isFinite(input.conventions.summary?.chunkCount ?? NaN)
    ? (input.conventions.summary?.chunkCount ?? 0)
    : conventionRules.length;
  const archivedCount = Number.isFinite(stats.archivedChunkCount ?? NaN) ? (stats.archivedChunkCount ?? 0) : 0;

  return {
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    empty: totalChunks === 0 && keyFiles.length === 0 && conventionRules.length === 0,
    project: {
      projectId: stats.projectId,
      provider: stats.llmProvider ?? 'n/a',
      memoryCount: totalChunks,
      graphNodeCount,
      graphEdgeCount: Number.isFinite(input.graph.edgeCount ?? NaN) ? (input.graph.edgeCount ?? 0) : 0,
      conventionFileCount,
      conventionChunkCount,
      archivedCount
    },
    clusters,
    conventionRules,
    keyFiles
  };
}

export async function loadKnowledgeBriefing(
  runtime: KnowledgeRuntimeLike,
  options: {
    scope?: MemoryScope;
    graphLimit?: number;
    conventionLimit?: number;
  } = {}
): Promise<KnowledgeBriefing> {
  const stats = runtime.getStats();
  const scope = options.scope ?? {
    level: 'project',
    projectId: stats.projectId
  };

  const [graphResult, conventionsResult] = await Promise.all([
    runtime.inspect({ view: 'graph', limit: options.graphLimit ?? 8 }),
    runtime.inspect({ view: 'conventions', limit: options.conventionLimit ?? 8 })
  ]);

  const graph = isRecord(graphResult.data) ? (graphResult.data as GraphInspectOutput) : {};
  const conventions = isRecord(conventionsResult.data) ? (conventionsResult.data as ConventionInspectOutput) : {};
  const chunks = runtime.listActiveChunks(scope);

  return buildKnowledgeBriefing({
    stats,
    chunks,
    graph,
    conventions
  });
}
