function normalizeTokenBoundaries(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_/\\.-]+/g, ' ');
}

export function normalizeSearchText(text: string): string {
  return normalizeTokenBoundaries(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeText(text: string): string[] {
  const normalized = normalizeSearchText(text);
  if (normalized.length === 0) {
    return [];
  }

  return normalized
    .split(' ')
    .map((token) => token.trim())
    .filter((token) => token.length > 1);
}

export function lexicalOverlapScore(query: string | readonly string[], candidate: string): number {
  const queryTokens = typeof query === 'string' ? tokenizeText(query) : [...query];
  const candidateTokens = tokenizeText(candidate);

  if (queryTokens.length === 0 || candidateTokens.length === 0) {
    return 0;
  }

  const candidateSet = new Set(candidateTokens);
  let overlap = 0;
  for (const token of queryTokens) {
    if (candidateSet.has(token)) {
      overlap += 1;
    }
  }

  const precision = overlap / candidateSet.size;
  const recall = overlap / queryTokens.length;

  if (precision === 0 || recall === 0) {
    return 0;
  }

  return (2 * precision * recall) / (precision + recall);
}

export function dedupeStrings(values: readonly string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter((value) => value.length > 0)));
}
