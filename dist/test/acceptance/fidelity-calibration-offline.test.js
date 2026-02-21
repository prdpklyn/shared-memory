import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FidelityValidator } from '../../src/compression/fidelity-validator.js';
import { LocalDeterministicLLMClient } from '../../src/mcp/local-llm-client.js';
async function loadCalibrationPairs(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const pairDirectories = entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort((left, right) => left.localeCompare(right));
    return Promise.all(pairDirectories.map(async (name) => {
        const base = path.join(directory, name);
        const original = await readFile(path.join(base, 'original.md'), 'utf8');
        const compressed = await readFile(path.join(base, 'compressed.yaml'), 'utf8');
        return { original, compressed };
    }));
}
function average(values) {
    if (values.length === 0) {
        return 0;
    }
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}
describe('Fidelity calibration (deterministic offline)', () => {
    it('keeps ordering signal: good >= tricky >= bad (within tolerance)', async () => {
        const client = new LocalDeterministicLLMClient({ embeddingDimensions: 16 });
        const validator = new FidelityValidator(client);
        const calibrationRoot = path.join(process.cwd(), 'test', 'calibration');
        const [goodPairs, badPairs, trickyPairs] = await Promise.all([
            loadCalibrationPairs(path.join(calibrationRoot, 'good-compressions')),
            loadCalibrationPairs(path.join(calibrationRoot, 'bad-compressions')),
            loadCalibrationPairs(path.join(calibrationRoot, 'tricky-compressions'))
        ]);
        const [goodScores, badScores, trickyScores] = await Promise.all([
            validator.validateBatch(goodPairs),
            validator.validateBatch(badPairs),
            validator.validateBatch(trickyPairs)
        ]);
        const goodAverage = average(goodScores.map((item) => item.score));
        const badAverage = average(badScores.map((item) => item.score));
        const trickyAverage = average(trickyScores.map((item) => item.score));
        expect(goodAverage).toBeGreaterThanOrEqual(trickyAverage - 0.05);
        expect(trickyAverage).toBeGreaterThanOrEqual(badAverage - 0.05);
        expect(goodAverage).toBeGreaterThanOrEqual(badAverage);
    }, 60_000);
});
//# sourceMappingURL=fidelity-calibration-offline.test.js.map