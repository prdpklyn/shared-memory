import { v4 as uuidv4 } from 'uuid';

import { normalizeMemoryScope } from '../core/types.js';
import { buildPassiveFooter } from './footer.js';
import type { BudgetPacker } from './packer.js';
import { buildPackMetadata, type PositionOrderer } from './orderer.js';
import type { AdaptiveScorer } from './scorer.js';
import type {
  AssemblyRequest,
  Candidate,
  CandidateSource,
  OrderedPack,
  PackResult,
  ScoredCandidate,
  TaskType,
  TraceLogger
} from './types.js';

type ContextAssemblerOptions = {
  sources: CandidateSource[];
  scorer: AdaptiveScorer;
  packer: BudgetPacker;
  orderer: PositionOrderer;
  traceLogger: TraceLogger;
  getQueryEmbedding: (query: string) => Promise<number[]>;
  inspectionSink?: (snapshot: AssemblyInspectionSnapshot) => void;
};

export type AssemblyInspectionSnapshot = {
  capturedAt: string;
  request: {
    query: string;
    tokenBudget: number;
    taskType: TaskType;
    scope: OrderedPack['metadata']['scopeUsed'];
  };
  candidates: Candidate[];
  scoredCandidates: ScoredCandidate[];
  packResult: PackResult;
  orderedPack: OrderedPack;
};

function formatContextText(pack: OrderedPack): string {
  const sections = pack.items.map((entry, index) => {
    const label = `${index + 1}. [${entry.candidate.sourceType}] score=${entry.score.toFixed(2)} tokens=${entry.candidate.tokenCount}`;
    return `${label}\n${entry.candidate.content}`;
  });

  if (sections.length === 0) {
    sections.push('No context candidates fit within the requested budget.');
  }

  return [...sections, pack.footer].join('\n\n');
}

function collectSourceFiles(candidate: Candidate): string[] {
  const files = [
    ...(candidate.provenance.sourceFile === undefined ? [] : [candidate.provenance.sourceFile]),
    ...(candidate.provenance.sourceFiles ?? [])
  ]
    .map((file) => file.trim())
    .filter((file) => file.length > 0);

  return [...new Set(files)].sort((left, right) => left.localeCompare(right));
}

export class ContextAssembler {
  private readonly sources: CandidateSource[];
  private readonly scorer: AdaptiveScorer;
  private readonly packer: BudgetPacker;
  private readonly orderer: PositionOrderer;
  private readonly traceLogger: TraceLogger;
  private readonly getQueryEmbedding: (query: string) => Promise<number[]>;
  private readonly inspectionSink?: (snapshot: AssemblyInspectionSnapshot) => void;

  public constructor(options: ContextAssemblerOptions) {
    this.sources = options.sources;
    this.scorer = options.scorer;
    this.packer = options.packer;
    this.orderer = options.orderer;
    this.traceLogger = options.traceLogger;
    this.getQueryEmbedding = options.getQueryEmbedding;
    this.inspectionSink = options.inspectionSink;
  }

  public async assemble(request: AssemblyRequest): Promise<OrderedPack> {
    const startedAt = Date.now();
    const normalizedScope = normalizeMemoryScope(request.scope);
    const taskType = request.taskType ?? 'general';
    const tokenBudget = Math.max(1, Math.floor(request.tokenBudget));
    const queryEmbedding = await this.getQueryEmbedding(request.query);

    const candidatesBySource = await Promise.all(
      this.sources.map((source) =>
        source.generate({
          query: request.query,
          queryEmbedding,
          scope: normalizedScope,
          tokenBudget,
          taskType
        })
      )
    );

    const candidates = candidatesBySource.flat();
    const scored = this.scorer.score(candidates, taskType);
    const packed = this.packer.pack(scored, {
      tokenBudget,
      diversityPenalty: request.diversityPenalty,
      overlapThreshold: request.overlapThreshold,
      sourceBudgetRatios: request.sourceBudgetRatios
    });
    const metadata = buildPackMetadata(
      packed.selected,
      packed,
      normalizedScope,
      taskType,
      Date.now() - startedAt,
      tokenBudget
    );
    const ordered = this.orderer.order(packed, metadata);
    const traceId = uuidv4();
    const footer = buildPassiveFooter(ordered.metadata);
    const pack: OrderedPack = {
      ...ordered,
      traceId,
      footer,
      contextText: ''
    };
    pack.contextText = formatContextText(pack);

    this.inspectionSink?.({
      capturedAt: new Date().toISOString(),
      request: {
        query: request.query,
        tokenBudget,
        taskType,
        scope: normalizedScope
      },
      candidates,
      scoredCandidates: scored,
      packResult: packed,
      orderedPack: pack
    });

    if (!request.dryRun) {
      this.traceLogger.logRetrieval({
        traceId,
        sessionId: normalizedScope.sessionId ?? 'global',
        projectId: normalizedScope.projectId,
        timestamp: new Date().toISOString(),
        query: request.query,
        taskType,
        packedItems: pack.items.map((entry) => ({
          id: entry.candidate.id,
          sourceType: entry.candidate.sourceType,
          score: entry.score,
          signals: entry.candidate.signals,
          sourceFiles: collectSourceFiles(entry.candidate)
        })),
        packedFiles: [...new Set(pack.items.flatMap((entry) => collectSourceFiles(entry.candidate)))],
        totalTokens: pack.metadata.totalTokens,
        retrievalLatencyMs: pack.metadata.retrievalLatencyMs
      });
    }

    return pack;
  }
}
