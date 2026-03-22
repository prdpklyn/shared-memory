import type { TokenCounter } from '../../core/types.js';
import type { Candidate, CandidateSource, SourceRequest } from '../types.js';
import type { SessionAction } from '../session-log.js';
import { SessionLog } from '../session-log.js';

type SessionSourceOptions = {
  sessionLog: SessionLog;
  tokenCounter: TokenCounter;
  maxActions?: number;
  nowProvider?: () => Date;
};

function tokenize(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .split(/[^a-z0-9_./-]+/i)
      .map((token) => token.trim())
      .filter((token) => token.length > 0)
  );
}

function computeLexicalSimilarity(query: string, text: string): number {
  const queryTokens = tokenize(query);
  const textTokens = tokenize(text);
  if (queryTokens.size === 0 || textTokens.size === 0) {
    return 0;
  }

  let overlap = 0;
  for (const token of queryTokens) {
    if (textTokens.has(token)) {
      overlap += 1;
    }
  }

  return overlap / queryTokens.size;
}

function formatActionContent(action: SessionAction): string {
  const parts = [`[session/${action.actionType}]`];

  if (action.topic) {
    parts.push(`topic=${action.topic}`);
  }

  if (action.files.length > 0) {
    parts.push(`files=${action.files.join(', ')}`);
  }

  const header = parts.join(' ');
  if (action.outcome) {
    return `${header}\n${action.outcome}`;
  }

  return header;
}

export class SessionSource implements CandidateSource {
  public readonly name = 'session-log';
  public readonly sourceType = 'session' as const;

  private readonly sessionLog: SessionLog;
  private readonly tokenCounter: TokenCounter;
  private readonly maxActions: number;

  public constructor(options: SessionSourceOptions) {
    this.sessionLog = options.sessionLog;
    this.tokenCounter = options.tokenCounter;
    this.maxActions = options.maxActions ?? 10;
  }

  public async generate(request: SourceRequest): Promise<Candidate[]> {
    if (request.scope.level !== 'session') {
      return [];
    }

    const actions = this.sessionLog.list({
      scope: request.scope,
      visibility: 'visible',
      limit: this.maxActions
    });

    return actions.map((action, index) => {
      const content = formatActionContent(action);
      const lexicalSimilarity = computeLexicalSimilarity(request.query, content);
      const recencyBase = actions.length <= 1 ? 1 : 1 - (index / actions.length);

      return {
        id: action.id,
        sourceType: this.sourceType,
        content,
        tokenCount: Math.max(1, this.tokenCounter.estimateTokens(content)),
        embedding: null,
        scope: action.scope,
        signals: {
          semanticSimilarity: lexicalSimilarity,
          decayScore: 0,
          sessionRecency: Math.max(0, Math.min(1, recencyBase)),
          graphRank: 0,
          decisionValue: action.importance
        },
        provenance: {
          ingestionTime: action.createdAt,
          topic: action.topic,
          sourceId: action.id
        }
      } satisfies Candidate;
    });
  }
}

export const __internal = Object.freeze({
  computeLexicalSimilarity,
  formatActionContent
});
