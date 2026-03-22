import type { TokenCounter } from '../../core/types.js';
import { resolveProjectScopeForSource } from '../project-identity.js';
import { lexicalOverlapScore } from '../text-similarity.js';
import { ConventionIngester } from '../conventions/convention-ingester.js';
import { priorityToScore } from '../conventions/adapter-interface.js';
import type { Candidate, CandidateSource, SourceRequest } from '../types.js';

type ConventionSourceOptions = {
  conventionIngester: ConventionIngester;
  tokenCounter: TokenCounter;
  projectId: string;
};

function buildConventionContent(
  format: string,
  kind: string,
  priority: string,
  sourceFiles: readonly string[],
  content: string,
  title?: string
): string {
  const lines = [
    `Convention (${format}/${kind}/${priority})`,
    `Sources: ${sourceFiles.join(', ')}`
  ];

  if (title && title.trim().length > 0) {
    lines.push(`Section: ${title.trim()}`);
  }

  lines.push(content);
  return lines.join('\n');
}

export class ConventionSource implements CandidateSource {
  public readonly name = 'convention-source';
  public readonly sourceType = 'convention' as const;

  private readonly conventionIngester: ConventionIngester;
  private readonly tokenCounter: TokenCounter;
  private readonly projectId: string;

  public constructor(options: ConventionSourceOptions) {
    this.conventionIngester = options.conventionIngester;
    this.tokenCounter = options.tokenCounter;
    this.projectId = options.projectId;
  }

  public async generate(request: SourceRequest): Promise<Candidate[]> {
    const scope = resolveProjectScopeForSource(request.scope, this.projectId);
    if (!scope) {
      return [];
    }

    const chunks = await this.conventionIngester.collect();
    const candidates: Candidate[] = [];
    const now = new Date().toISOString();

    for (const chunk of chunks) {
      const semanticSimilarity = lexicalOverlapScore(
        request.query,
        `${chunk.title ?? ''}\n${chunk.content}\n${chunk.sourceFiles.join(' ')}`
      );
      const priorityScore = priorityToScore(chunk.priority);
      const includeAlways = chunk.kind === 'constraint' || chunk.kind === 'policy';

      if (semanticSimilarity === 0 && !includeAlways) {
        continue;
      }

      const content = buildConventionContent(
        chunk.format,
        chunk.kind,
        chunk.priority,
        chunk.sourceFiles,
        chunk.content,
        chunk.title
      );

      candidates.push({
        id: chunk.id,
        sourceType: 'convention',
        content,
        tokenCount: this.tokenCounter.estimateTokens(content),
        embedding: null,
        scope,
        signals: {
          semanticSimilarity: includeAlways ? Math.max(semanticSimilarity, priorityScore * 0.35) : semanticSimilarity,
          decayScore: priorityScore,
          sessionRecency: 0,
          graphRank: 0,
          decisionValue: Math.min(1, priorityScore + (chunk.kind === 'constraint' || chunk.kind === 'policy' ? 0.15 : 0))
        },
        provenance: {
          sourceFile: chunk.filePath,
          sourceFiles: chunk.sourceFiles,
          ingestionTime: now,
          conventionFormat: chunk.format
        }
      });
    }

    return candidates;
  }
}
