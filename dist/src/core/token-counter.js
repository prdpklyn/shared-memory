export function createTokenCounter(config) {
    const estimateFromChars = (charCount) => Math.ceil((charCount / config.charsPerToken) * (1 + config.safetyMargin));
    return {
        estimateTokens(text) {
            return estimateFromChars(text.length);
        },
        fitsInBudget(text, budgetTokens) {
            return estimateFromChars(text.length) <= budgetTokens;
        },
        remainingBudget(usedChars, budgetTokens) {
            const clampedUsedChars = Math.max(0, usedChars);
            const remaining = budgetTokens - estimateFromChars(clampedUsedChars);
            return Math.max(0, remaining);
        }
    };
}
//# sourceMappingURL=token-counter.js.map