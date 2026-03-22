import type { CandidateSourceType, PackMetadata } from './types.js';

function formatScope(metadata: PackMetadata): string {
  const { scopeUsed } = metadata;
  if (scopeUsed.level === 'global') {
    return 'global';
  }

  const parts: string[] = [scopeUsed.level];

  if (scopeUsed.projectId) {
    parts.push(`project=${scopeUsed.projectId}`);
  }

  if (scopeUsed.sessionId) {
    parts.push(`session=${scopeUsed.sessionId}`);
  }

  return parts.join(' / ');
}

function formatSourceEntry(
  sourceType: CandidateSourceType,
  entry: { count: number; tokens: number }
): string | null {
  if (entry.count <= 0) {
    return null;
  }

  const label = sourceType;
  return `${entry.count} ${label}`;
}

export function buildPassiveFooter(metadata: PackMetadata, explicitTokenBudget?: number): string {
  const tokenBudget = explicitTokenBudget ?? metadata.tokenBudget ?? metadata.totalTokens;
  const usedBudget = tokenBudget <= 0 ? 0 : (metadata.totalTokens / tokenBudget) * 100;
  const sourceSummary = (Object.entries(metadata.sourceBreakdown) as Array<
    [CandidateSourceType, { count: number; tokens: number }]
  >)
    .map(([sourceType, entry]) => formatSourceEntry(sourceType, entry))
    .filter((entry): entry is string => entry !== null)
    .join(', ');

  return [
    '--- memory context ---',
    `Sources: ${sourceSummary || 'none'}`,
    `Budget: ${metadata.totalTokens} / ${tokenBudget} tokens (${usedBudget.toFixed(1)}%)`,
    `Top signal: ${metadata.topScore.toFixed(2)} (${metadata.taskTypeUsed})`,
    `Task: ${metadata.taskTypeUsed}`,
    `Scope: ${formatScope(metadata)}`,
    '---'
  ].join('\n');
}
