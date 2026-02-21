import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AnthropicLLMClient } from '../../src/compression/llm-client.js';
import { FidelityValidator } from '../../src/compression/fidelity-validator.js';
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
const runLiveCalibration = process.env.RUN_LIVE_CALIBRATION === 'true';
const describeLive = runLiveCalibration ? describe : describe.skip;
describeLive('Fidelity calibration (live network)', () => {
    it('scores good > 0.8, bad < 0.7, tricky > 0.75 across calibration corpus', async () => {
        const apiKey = process.env.ANTHROPIC_API_KEY;
        if (!apiKey) {
            throw new Error('ANTHROPIC_API_KEY must be set when RUN_LIVE_CALIBRATION=true');
        }
        const client = new AnthropicLLMClient({ apiKey });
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
        expect(goodAverage).toBeGreaterThan(0.8);
        expect(badAverage).toBeLessThan(0.7);
        expect(trickyAverage).toBeGreaterThan(0.75);
    }, 120_000);
});
//# sourceMappingURL=fidelity-calibration.test.js.map