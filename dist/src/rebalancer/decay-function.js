const DAYS_TO_MILLISECONDS = 1000 * 60 * 60 * 24;
const NEVER_ACCESSED_SCORE = 1.0;
const MINIMUM_DECAY_SCORE = 0.01;
function assertFinite(value, label) {
    if (!Number.isFinite(value)) {
        throw new Error(`${label} must be a finite number`);
    }
}
export function calculateDecayScore(accessCount, lastAccessedAt, now, lambda) {
    assertFinite(accessCount, 'accessCount');
    assertFinite(lambda, 'lambda');
    if (accessCount < 0) {
        throw new Error('accessCount must be non-negative');
    }
    if (lambda < 0) {
        throw new Error('lambda must be non-negative');
    }
    if (lastAccessedAt === null) {
        return NEVER_ACCESSED_SCORE;
    }
    const lastAccessedDate = new Date(lastAccessedAt);
    if (Number.isNaN(lastAccessedDate.getTime())) {
        throw new Error('lastAccessedAt must be a valid ISO timestamp when provided');
    }
    const elapsedDays = (now.getTime() - lastAccessedDate.getTime()) / DAYS_TO_MILLISECONDS;
    const nonNegativeElapsedDays = Math.max(0, elapsedDays);
    const rawScore = accessCount * Math.exp(-lambda * nonNegativeElapsedDays);
    /* c8 ignore next */
    if (!Number.isFinite(rawScore)) {
        throw new Error('decay score calculation produced a non-finite value');
    }
    return Math.max(MINIMUM_DECAY_SCORE, rawScore);
}
//# sourceMappingURL=decay-function.js.map