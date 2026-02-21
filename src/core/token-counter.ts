import type { TokenCounter, TokenCounterConfig } from './types.js';

export function createTokenCounter(config: TokenCounterConfig): TokenCounter {
  const estimateFromChars = (charCount: number): number =>
    Math.ceil((charCount / config.charsPerToken) * (1 + config.safetyMargin));

  return {
    estimateTokens(text: string): number {
      return estimateFromChars(text.length);
    },

    fitsInBudget(text: string, budgetTokens: number): boolean {
      return estimateFromChars(text.length) <= budgetTokens;
    },

    remainingBudget(usedChars: number, budgetTokens: number): number {
      const clampedUsedChars = Math.max(0, usedChars);
      const remaining = budgetTokens - estimateFromChars(clampedUsedChars);
      return Math.max(0, remaining);
    }
  };
}
