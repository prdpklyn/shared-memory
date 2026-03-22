import type { LLMClient } from '../compression/llm-client.js';

export const OPERATION_TYPES = ['embedding', 'compression', 'question_generation', 'answering'] as const;
export type OperationType = (typeof OPERATION_TYPES)[number];

export const ROUTE_TARGETS = ['local', 'cloud'] as const;
export type RouteTarget = (typeof ROUTE_TARGETS)[number];

export type RoutingDecision = {
  target: RouteTarget;
  fallbackTarget: RouteTarget | null;
  reason: string;
};

export type CostRouterStats = {
  hasLocalClient: boolean;
  hasCloudClient: boolean;
  preferLocalCompression: boolean;
  fidelityThreshold: number;
  lastFidelityScore: number | null;
  currentDecisions: Record<OperationType, RouteTarget>;
  operationCounts: Record<OperationType, number>;
  fallbackCounts: Record<OperationType, number>;
};

export type CostRouterOptions = {
  hasLocalClient: boolean;
  hasCloudClient: boolean;
  preferLocalCompression?: boolean;
  fidelityThreshold?: number;
};

export type RoutedLLMClientOptions = {
  router: CostRouter;
  localClient?: LLMClient;
  cloudClient?: LLMClient;
};

function createOperationCounts(): Record<OperationType, number> {
  return {
    embedding: 0,
    compression: 0,
    question_generation: 0,
    answering: 0
  };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export class CostRouter {
  private readonly hasLocalClient: boolean;
  private readonly hasCloudClient: boolean;
  private readonly preferLocalCompression: boolean;
  private readonly fidelityThreshold: number;

  private lastFidelityScore: number | null = null;
  private readonly operationCounts = createOperationCounts();
  private readonly fallbackCounts = createOperationCounts();

  public constructor(options: CostRouterOptions) {
    this.hasLocalClient = options.hasLocalClient;
    this.hasCloudClient = options.hasCloudClient;
    this.preferLocalCompression = options.preferLocalCompression ?? false;
    this.fidelityThreshold = clamp01(options.fidelityThreshold ?? 0.85);

    if (!this.hasLocalClient && !this.hasCloudClient) {
      throw new Error('CostRouter requires at least one LLM client.');
    }
  }

  public routeOperation(operation: OperationType): RoutingDecision {
    const target = this.pickTarget(operation);
    const fallbackTarget =
      target === 'local'
        ? (this.hasCloudClient ? 'cloud' : null)
        : (this.hasLocalClient ? 'local' : null);

    return {
      target,
      fallbackTarget,
      reason: this.buildReason(operation, target)
    };
  }

  public recordExecution(operation: OperationType, decision: RoutingDecision, actualTarget: RouteTarget): void {
    this.operationCounts[operation] += 1;
    if (actualTarget !== decision.target) {
      this.fallbackCounts[operation] += 1;
    }
  }

  public recordFidelityScore(score: number): void {
    if (!Number.isFinite(score)) {
      return;
    }

    this.lastFidelityScore = clamp01(score);
  }

  public getStats(): CostRouterStats {
    const currentDecisions = {} as Record<OperationType, RouteTarget>;
    for (const operation of OPERATION_TYPES) {
      currentDecisions[operation] = this.pickTarget(operation);
    }

    return {
      hasLocalClient: this.hasLocalClient,
      hasCloudClient: this.hasCloudClient,
      preferLocalCompression: this.preferLocalCompression,
      fidelityThreshold: this.fidelityThreshold,
      lastFidelityScore: this.lastFidelityScore,
      currentDecisions,
      operationCounts: { ...this.operationCounts },
      fallbackCounts: { ...this.fallbackCounts }
    };
  }

  private pickTarget(operation: OperationType): RouteTarget {
    if (operation === 'embedding') {
      if (this.hasLocalClient) {
        return 'local';
      }

      return 'cloud';
    }

    if (operation === 'compression') {
      if (this.hasLocalClient && !this.hasCloudClient) {
        return 'local';
      }

      if (!this.hasLocalClient) {
        return 'cloud';
      }

      if (!this.hasCloudClient) {
        return 'local';
      }

      if (!this.preferLocalCompression) {
        return 'cloud';
      }

      if (this.lastFidelityScore === null || this.lastFidelityScore >= this.fidelityThreshold) {
        return 'local';
      }

      return 'cloud';
    }

    if (this.hasCloudClient) {
      return 'cloud';
    }

    return 'local';
  }

  private buildReason(operation: OperationType, target: RouteTarget): string {
    if (operation === 'embedding') {
      return target === 'local'
        ? 'Embeddings prefer local execution to avoid remote cost and keep vectors stable.'
        : 'Cloud embeddings are used because no local embedding client is available.';
    }

    if (operation === 'compression') {
      if (target === 'local') {
        return this.lastFidelityScore === null
          ? 'Compression starts local and will fall back to cloud if fidelity drops.'
          : `Compression stays local because recent fidelity ${this.lastFidelityScore.toFixed(2)} meets the threshold.`;
      }

      if (!this.preferLocalCompression) {
        return 'Compression is routed to cloud because this runtime does not prefer local-first compression.';
      }

      return this.lastFidelityScore === null
        ? 'Compression is routed to cloud because no trusted local fidelity score is available.'
        : `Compression is routed to cloud because recent fidelity ${this.lastFidelityScore.toFixed(2)} is below threshold.`;
    }

    return target === 'cloud'
      ? 'Reasoning-heavy operations prefer cloud quality when available.'
      : 'Reasoning-heavy operations fall back to local execution because no cloud client is available.';
  }
}

export class RoutedLLMClient implements LLMClient {
  private readonly router: CostRouter;
  private readonly localClient?: LLMClient;
  private readonly cloudClient?: LLMClient;

  public constructor(options: RoutedLLMClientOptions) {
    this.router = options.router;
    this.localClient = options.localClient;
    this.cloudClient = options.cloudClient;
  }

  public async compress(content: string, memoryType: Parameters<LLMClient['compress']>[1]): Promise<string> {
    return this.invoke('compression', (client) => client.compress(content, memoryType));
  }

  public async generateQuestions(content: string, count: number): Promise<string[]> {
    return this.invoke('question_generation', (client) => client.generateQuestions(content, count));
  }

  public async answerFromContext(question: string, context: string): Promise<string> {
    return this.invoke('answering', (client) => client.answerFromContext(question, context));
  }

  public async generateEmbedding(text: string): Promise<number[]> {
    return this.invoke('embedding', (client) => client.generateEmbedding(text));
  }

  private async invoke<T>(operation: OperationType, task: (client: LLMClient) => Promise<T>): Promise<T> {
    const decision = this.router.routeOperation(operation);
    const primaryClient = decision.target === 'local' ? this.localClient : this.cloudClient;
    const fallbackClient = decision.fallbackTarget === 'local' ? this.localClient : this.cloudClient;

    if (primaryClient) {
      this.router.recordExecution(operation, decision, decision.target);
      return task(primaryClient);
    }

    if (fallbackClient && decision.fallbackTarget) {
      this.router.recordExecution(operation, decision, decision.fallbackTarget);
      return task(fallbackClient);
    }

    throw new Error(`No LLM client available for ${operation}.`);
  }
}
