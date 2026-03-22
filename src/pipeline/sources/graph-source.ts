import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { TokenCounter } from '../../core/types.js';
import { GraphStore } from '../../graph/graph-store.js';
import { IncrementalGraphIndexer } from '../../graph/incremental-indexer.js';
import { resolveProjectScopeForSource } from '../project-identity.js';
import { tokenizeText } from '../text-similarity.js';
import type { Candidate, CandidateSource, SourceRequest } from '../types.js';

type GraphSourceOptions = {
  projectRoot: string;
  projectId: string;
  graphStore: GraphStore;
  graphIndexer: IncrementalGraphIndexer;
  tokenCounter: TokenCounter;
};

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function extractSnippet(content: string, query: string): string {
  const lines = content.split(/\r?\n/);
  const queryTokens = tokenizeText(query);

  const bestIndex = lines.findIndex((line) => {
    const lowerLine = line.toLowerCase();
    return queryTokens.some((token) => lowerLine.includes(token));
  });

  if (bestIndex === -1) {
    return lines.slice(0, 30).join('\n').trim();
  }

  const start = Math.max(0, bestIndex - 3);
  const end = Math.min(lines.length, bestIndex + 6);
  return lines.slice(start, end).join('\n').trim();
}

function buildGraphCandidateContent(
  filePath: string,
  language: string,
  graphRank: number,
  symbols: readonly string[],
  neighbors: readonly string[],
  snippet: string
): string {
  const lines = [
    `File: ${filePath}`,
    `Language: ${language}`,
    `Graph rank: ${graphRank.toFixed(2)}`
  ];

  if (symbols.length > 0) {
    lines.push(`Symbols: ${symbols.join(', ')}`);
  }

  if (neighbors.length > 0) {
    lines.push(`Neighbors: ${neighbors.join(', ')}`);
  }

  lines.push('Snippet:');
  lines.push(snippet);
  return lines.join('\n');
}

export class GraphSource implements CandidateSource {
  public readonly name = 'graph-source';
  public readonly sourceType = 'graph' as const;

  private readonly projectRoot: string;
  private readonly projectId: string;
  private readonly graphStore: GraphStore;
  private readonly graphIndexer: IncrementalGraphIndexer;
  private readonly tokenCounter: TokenCounter;

  public constructor(options: GraphSourceOptions) {
    this.projectRoot = options.projectRoot;
    this.projectId = options.projectId;
    this.graphStore = options.graphStore;
    this.graphIndexer = options.graphIndexer;
    this.tokenCounter = options.tokenCounter;
  }

  public async generate(request: SourceRequest): Promise<Candidate[]> {
    const scope = resolveProjectScopeForSource(request.scope, this.projectId);
    if (!scope) {
      return [];
    }

    await this.graphIndexer.ensureIndexed();

    const seedLimit = Math.max(3, Math.min(8, Math.ceil(request.tokenBudget / 250)));
    const seeds = this.graphStore.searchFiles(request.query, seedLimit);
    if (seeds.length === 0) {
      return [];
    }

    const neighborDepth = request.taskType === 'architecture' ? 2 : 1;
    const neighbors = this.graphStore.expandNeighbors(
      seeds.map((seed) => seed.filePath),
      neighborDepth,
      12
    );

    const ranked = new Map<string, { semanticSimilarity: number; graphRank: number }>();
    for (const seed of seeds) {
      ranked.set(seed.filePath, {
        semanticSimilarity: seed.queryScore,
        graphRank: seed.graphRank
      });
    }

    for (const neighbor of neighbors) {
      const existing = ranked.get(neighbor.filePath);
      const boostedSimilarity = clamp01(Math.max(existing?.semanticSimilarity ?? 0, 0.2 + neighbor.graphRank * 0.5));
      ranked.set(neighbor.filePath, {
        semanticSimilarity: boostedSimilarity,
        graphRank: neighbor.graphRank
      });
    }

    const candidates: Candidate[] = [];
    const now = new Date().toISOString();

    for (const [filePath, signals] of ranked.entries()) {
      const node = this.graphStore.getFileNodeByPath(filePath);
      if (!node) {
        continue;
      }

      const content = await readFile(join(this.projectRoot, filePath), 'utf8');
      const snippet = extractSnippet(content, request.query);
      const neighborsForFile = this.graphStore.listConnectedFilePaths(filePath, 4);
      const candidateContent = buildGraphCandidateContent(
        filePath,
        node.language,
        node.graphRank,
        node.symbols,
        neighborsForFile,
        snippet
      );

      candidates.push({
        id: node.id,
        sourceType: 'graph',
        content: candidateContent,
        tokenCount: this.tokenCounter.estimateTokens(candidateContent),
        embedding: null,
        scope,
        signals: {
          semanticSimilarity: signals.semanticSimilarity,
          decayScore: 0.15,
          sessionRecency: 0,
          graphRank: signals.graphRank,
          decisionValue: clamp01(0.2 + signals.semanticSimilarity * 0.4 + signals.graphRank * 0.4)
        },
        provenance: {
          sourceFile: filePath,
          ingestionTime: now,
          sourceId: node.id
        }
      });
    }

    candidates.sort((left, right) => {
      if (left.signals.semanticSimilarity === right.signals.semanticSimilarity) {
        if (left.signals.graphRank === right.signals.graphRank) {
          return (left.provenance.sourceFile ?? '').localeCompare(right.provenance.sourceFile ?? '');
        }
        return right.signals.graphRank - left.signals.graphRank;
      }

      return right.signals.semanticSimilarity - left.signals.semanticSimilarity;
    });

    return candidates;
  }
}
