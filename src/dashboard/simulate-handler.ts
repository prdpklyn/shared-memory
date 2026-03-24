import type { MemoryRuntime } from '../mcp/runtime.js';
import { TASK_TYPES, type TaskType } from '../pipeline/types.js';

export type SimulateRequestBody = {
  query: string;
  taskType: TaskType;
  tokenBudget: number;
};

export type SimulateSelectedItem = {
  id: string;
  sourceType: string;
  score: number;
  utilityPerToken: number;
  tokenCount: number;
  scope: {
    level: string;
    projectId?: string;
    sessionId?: string;
  };
  reason: string;
  provenance: Record<string, unknown>;
  signals: Record<string, unknown>;
};

export type SimulateDroppedItem = {
  candidateId: string;
  sourceType: string;
  reason: string;
  detail: string;
  tokenCount: number;
  score: number;
  utilityPerToken: number;
  remainingBudget: number;
  sourceCap?: number;
  overlapPenalty?: number;
  marginalGain?: number;
};

export type SimulateResponse = {
  ok: true;
  request: {
    query: string;
    taskType: TaskType;
    tokenBudget: number;
  };
  traceId: string;
  summary: {
    selectedCount: number;
    droppedCount: number;
    totalTokens: number;
    budgetUsed: number;
    footer: string;
    contextText: string;
  };
  selected: SimulateSelectedItem[];
  dropped: SimulateDroppedItem[];
  droppedByReason: Record<string, number>;
};

export type SimulateErrorResponse = {
  ok: false;
  error: string;
};

export type SimulateResult = SimulateResponse | SimulateErrorResponse;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeTaskType(value: unknown): TaskType {
  return TASK_TYPES.includes(value as TaskType) ? (value as TaskType) : 'general';
}

function normalizeTokenBudget(value: unknown): number {
  const parsed = typeof value === 'string' ? Number(value) : Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 1200;
  }

  return Math.floor(parsed);
}

export function parseSimulateRequestBody(body: unknown): SimulateRequestBody {
  if (!isRecord(body)) {
    throw new Error('Simulation payload must be a JSON object.');
  }

  const query = typeof body.query === 'string' ? body.query.trim() : '';
  if (query.length === 0) {
    throw new Error('query is required for /api/simulate.');
  }

  return {
    query,
    taskType: normalizeTaskType(body.taskType),
    tokenBudget: normalizeTokenBudget(body.tokenBudget)
  };
}

function toSelectedItem(entry: Record<string, unknown>): SimulateSelectedItem {
  return {
    id: String(entry.id ?? ''),
    sourceType: String(entry.sourceType ?? 'custom'),
    score: Number(entry.score ?? 0),
    utilityPerToken: Number(entry.utilityPerToken ?? 0),
    tokenCount: Number(entry.tokenCount ?? 0),
    scope: isRecord(entry.scope)
      ? {
          level: String(entry.scope.level ?? 'global'),
          projectId: typeof entry.scope.projectId === 'string' ? entry.scope.projectId : undefined,
          sessionId: typeof entry.scope.sessionId === 'string' ? entry.scope.sessionId : undefined
        }
      : { level: 'global' },
    reason: String(entry.reason ?? 'Selected after utility ranking.'),
    provenance: isRecord(entry.provenance) ? entry.provenance : {},
    signals: isRecord(entry.signals) ? entry.signals : {}
  };
}

function toDroppedItem(entry: Record<string, unknown>): SimulateDroppedItem {
  return {
    candidateId: String(entry.candidateId ?? ''),
    sourceType: String(entry.sourceType ?? 'custom'),
    reason: String(entry.reason ?? 'unknown'),
    detail: String(entry.detail ?? 'Dropped during packing.'),
    tokenCount: Number(entry.tokenCount ?? 0),
    score: Number(entry.score ?? 0),
    utilityPerToken: Number(entry.utilityPerToken ?? 0),
    remainingBudget: Number(entry.remainingBudget ?? 0),
    sourceCap: typeof entry.sourceCap === 'number' ? entry.sourceCap : undefined,
    overlapPenalty: typeof entry.overlapPenalty === 'number' ? entry.overlapPenalty : undefined,
    marginalGain: typeof entry.marginalGain === 'number' ? entry.marginalGain : undefined
  };
}

export async function simulatePackContext(
  runtime: Pick<MemoryRuntime, 'simulatePackContext' | 'inspect' | 'getStats'>,
  body: unknown
): Promise<SimulateResponse> {
  const request = parseSimulateRequestBody(body);
  const tokenBudget = request.tokenBudget ?? 1200;
  const traceCountBefore = Number(runtime.getStats().traceCount ?? 0);

  const pack = await runtime.simulatePackContext({
    query: request.query,
    taskType: request.taskType,
    tokenBudget
  });
  const inspection = await runtime.inspect({
    view: 'pack',
    traceId: pack.traceId,
    limit: 100
  });
  const packData = isRecord(inspection.data) ? inspection.data : {};
  const selected = Array.isArray(pack.items)
    ? pack.items.map((entry) => toSelectedItem({
        id: entry.candidate.id,
        sourceType: entry.candidate.sourceType,
        score: entry.score,
        utilityPerToken: entry.utilityPerToken,
        tokenCount: entry.candidate.tokenCount,
        scope: entry.candidate.scope,
        reason: 'Selected by utility per token and diversity-aware packing.',
        provenance: entry.candidate.provenance,
        signals: entry.candidate.signals
      }))
    : [];
  const dropped = Array.isArray(packData.droppedItems)
    ? packData.droppedItems.map((entry) => toDroppedItem(isRecord(entry) ? entry : {}))
    : [];

  const traceCountAfter = Number(runtime.getStats().traceCount ?? 0);

  if (traceCountAfter !== traceCountBefore) {
    throw new Error('Simulation should not persist retrieval traces.');
  }

  return {
    ok: true,
    request: {
      query: request.query,
      taskType: request.taskType,
      tokenBudget
    },
    traceId: pack.traceId,
    summary: {
      selectedCount: selected.length,
      droppedCount: dropped.length,
      totalTokens: pack.metadata.totalTokens,
      budgetUsed: tokenBudget === 0 ? 0 : pack.metadata.totalTokens / tokenBudget,
      footer: pack.footer,
      contextText: pack.contextText
    },
    selected,
    dropped,
    droppedByReason: isRecord(packData.droppedByReason) ? packData.droppedByReason as Record<string, number> : {}
  };
}
