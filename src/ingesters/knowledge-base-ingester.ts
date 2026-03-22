import {
  formatForStorage
} from '../formatter/memory-formatter.js';
import type {
  MemoryChunk,
  MemoryFormatterFns,
  MemoryIngester,
  MemoryScope,
  SemanticCluster
} from '../core/types.js';
import { parseMarkdownSections, type MarkdownSection } from '../parser/markdown-parser.js';
import {
  classifySection,
  clusterSections
} from '../parser/semantic-clusterer.js';
import {
  detectTables,
  tableToTOON
} from '../parser/table-detector.js';
import { MemoryStore } from '../storage/memory-store.js';
import { DuplicateChunkError, IngesterValidationError } from './errors.js';
import { assertNonEmptyString, normalizeIngesterScope, normalizeWhitespace } from './utils.js';
import { buildPendingChunkInput } from './write-helpers.js';

export type KnowledgeBaseInput = {
  content: string;
  source?: string;
  maxChunkChars?: number;
  scope?: MemoryScope;
};

type FormatterDependency = Pick<MemoryFormatterFns, 'formatForStorage'>;

type KnowledgeDependencies = {
  parseMarkdownSections: (markdown: string) => MarkdownSection[];
  clusterSections: (sections: MarkdownSection[]) => Map<SemanticCluster, MarkdownSection[]>;
  classifySection: (section: MarkdownSection) => SemanticCluster;
  detectTables: (content: string) => ReturnType<typeof detectTables>;
  tableToTOON: (table: ReturnType<typeof detectTables>[number]) => string;
};

export type KnowledgeBaseIngesterOptions = {
  store: MemoryStore;
  formatter?: FormatterDependency;
  dependencies?: Partial<KnowledgeDependencies>;
};

type ChunkCandidate = {
  topic: string;
  cluster: SemanticCluster;
  content: string;
  related: string[];
  sectionCount: number;
};

const KNOWLEDGE_SOURCE_INGESTER = 'knowledge-base';

function connectClusters(
  graph: Map<SemanticCluster, Set<SemanticCluster>>,
  left: SemanticCluster,
  right: SemanticCluster
): void {
  if (left === right) {
    return;
  }

  const leftSet = graph.get(left) ?? new Set<SemanticCluster>();
  leftSet.add(right);
  graph.set(left, leftSet);

  const rightSet = graph.get(right) ?? new Set<SemanticCluster>();
  rightSet.add(left);
  graph.set(right, rightSet);
}

function addSiblingRelations(
  sections: readonly MarkdownSection[],
  classify: (section: MarkdownSection) => SemanticCluster,
  graph: Map<SemanticCluster, Set<SemanticCluster>>
): void {
  for (let index = 1; index < sections.length; index += 1) {
    const previous = sections[index - 1];
    const current = sections[index];
    if (!previous || !current) {
      continue;
    }

    connectClusters(graph, classify(previous), classify(current));
  }
}

function detectClusterRelations(
  sections: readonly MarkdownSection[],
  classify: (section: MarkdownSection) => SemanticCluster
): Map<SemanticCluster, Set<SemanticCluster>> {
  const graph = new Map<SemanticCluster, Set<SemanticCluster>>();

  const walk = (nodes: readonly MarkdownSection[]): void => {
    addSiblingRelations(nodes, classify, graph);

    for (const node of nodes) {
      const parentCluster = classify(node);
      for (const child of node.subsections) {
        connectClusters(graph, parentCluster, classify(child));
      }
      if (node.subsections.length > 0) {
        walk(node.subsections);
      }
    }
  };

  walk(sections);
  return graph;
}

function buildTopic(cluster: SemanticCluster, sections: readonly MarkdownSection[]): string {
  const firstTitle = sections[0]?.title ?? cluster.toLowerCase();
  const normalizedTitle = normalizeWhitespace(firstTitle);
  if (normalizedTitle.length > 0) {
    return normalizedTitle;
  }

  return cluster.toLowerCase();
}

function buildSectionPayload(
  section: MarkdownSection,
  tableDetector: (content: string) => ReturnType<typeof detectTables>,
  toonFormatter: (table: ReturnType<typeof detectTables>[number]) => string
): Record<string, unknown> {
  const tables = tableDetector(section.content)
    .map((table) => toonFormatter(table))
    .filter((toon) => toon.trim().length > 0);
  const payload: Record<string, unknown> = {
    title: section.title,
    level: section.level,
    content: section.content
  };

  if (tables.length > 0) {
    payload.tables = tables;
  }

  return payload;
}

export class KnowledgeBaseIngester implements MemoryIngester<KnowledgeBaseInput, MemoryChunk[]> {
  public readonly memoryType = 'knowledge';
  public readonly updateSemantics = 'immutable';

  private readonly store: MemoryStore;
  private readonly formatter: FormatterDependency;
  private readonly dependencies: KnowledgeDependencies;

  public constructor(options: KnowledgeBaseIngesterOptions) {
    this.store = options.store;
    this.formatter = options.formatter ?? { formatForStorage };

    this.dependencies = {
      parseMarkdownSections,
      clusterSections,
      classifySection,
      detectTables,
      tableToTOON,
      ...options.dependencies
    };
  }

  public async ingest(input: KnowledgeBaseInput): Promise<MemoryChunk[]> {
    const content = assertNonEmptyString(input.content, 'content');
    const source = input.source ? assertNonEmptyString(input.source, 'source') : undefined;
    const scope = normalizeIngesterScope(input.scope);

    if (
      input.maxChunkChars !== undefined
      && (!Number.isFinite(input.maxChunkChars) || input.maxChunkChars <= 0)
    ) {
      throw new IngesterValidationError('maxChunkChars must be a positive number.', 'maxChunkChars');
    }

    const sections = this.dependencies.parseMarkdownSections(content);
    const groupedByCluster = this.dependencies.clusterSections(sections);
    const relationGraph = detectClusterRelations(sections, this.dependencies.classifySection);

    const topicByCluster = new Map<SemanticCluster, string>();
    for (const [cluster, clusterSectionsList] of groupedByCluster.entries()) {
      topicByCluster.set(cluster, buildTopic(cluster, clusterSectionsList));
    }

    const candidates: ChunkCandidate[] = [];
    for (const [cluster, clusterSectionsList] of groupedByCluster.entries()) {
      const topic = topicByCluster.get(cluster) ?? buildTopic(cluster, clusterSectionsList);
      const relatedClusters = relationGraph.get(cluster) ?? new Set<SemanticCluster>();
      const relatedTopics = Array.from(relatedClusters)
        .map((candidateCluster) => topicByCluster.get(candidateCluster))
        .filter((candidateTopic): candidateTopic is string => candidateTopic !== undefined)
        .filter((candidateTopic) => candidateTopic !== topic)
        .sort((left, right) => left.localeCompare(right));

      const sectionPayloads = clusterSectionsList.map((section) =>
        buildSectionPayload(
          section,
          this.dependencies.detectTables,
          this.dependencies.tableToTOON
        )
      );

      const payload: Record<string, unknown> = {
        topic,
        cluster,
        sections: sectionPayloads
      };

      if (source) {
        payload.source = source;
      }

      if (relatedTopics.length > 0) {
        payload.related = relatedTopics;
      }

      const formatted = this.formatter.formatForStorage(payload);
      candidates.push({
        topic,
        cluster,
        content: formatted,
        related: relatedTopics,
        sectionCount: clusterSectionsList.length
      });
    }

    const existingTopics = this.store.getExistingTopicsByMemoryType(
      this.memoryType,
      candidates.map((candidate) => candidate.topic),
      {
        scope,
        visibility: 'exact'
      }
    );
    const pendingTopics = new Set<string>();

    for (const candidate of candidates) {
      if (existingTopics.has(candidate.topic) || pendingTopics.has(candidate.topic)) {
        throw new DuplicateChunkError(candidate.topic, this.memoryType);
      }
      pendingTopics.add(candidate.topic);
    }

    return candidates.map((candidate) =>
      this.store.insertRaw(buildPendingChunkInput({
        memoryType: this.memoryType,
        tier: 2,
        scope,
        topic: candidate.topic,
        cluster: candidate.cluster,
        content: candidate.content,
        related: candidate.related,
        sourceIngester: KNOWLEDGE_SOURCE_INGESTER,
        metadata: {
          source: source ?? null,
          sectionCount: candidate.sectionCount
        }
      }))
    );
  }
}
