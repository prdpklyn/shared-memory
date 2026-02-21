import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { stringify as stringifyYaml } from 'yaml';
import { parseAndValidateCompressionYaml, parseCompressionYaml, validateCompressionYamlStructure } from '../../src/compression/llm-client.js';
const VALID_FIXTURES = [
    'profile-update-response.yaml',
    'conversation-summary-response.yaml',
    'knowledge-chunk-response.yaml'
];
function loadFixture(filename) {
    const fullPath = path.join(process.cwd(), 'test', 'fixtures', 'compression', filename);
    return readFileSync(fullPath, 'utf8');
}
function randomWord(length) {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz';
    let result = '';
    for (let index = 0; index < length; index += 1) {
        const next = Math.floor(Math.random() * alphabet.length);
        result += alphabet[next] ?? 'a';
    }
    return result;
}
function randomValidYamlStructure() {
    const fieldCount = Math.floor(Math.random() * 4) + 1;
    const output = {};
    for (let index = 0; index < fieldCount; index += 1) {
        const key = `${randomWord(4)}_${index}`;
        const value = `${randomWord(6)} ${randomWord(6)} ${randomWord(6)}`;
        output[key] = value;
    }
    return output;
}
describe('LLM response schema contract', () => {
    it('parses valid fixture YAML files', () => {
        for (const fixture of VALID_FIXTURES) {
            const content = loadFixture(fixture);
            expect(() => parseCompressionYaml(content)).not.toThrow();
        }
    });
    it('validates expected structure for valid fixtures', () => {
        for (const fixture of VALID_FIXTURES) {
            const content = loadFixture(fixture);
            const parsed = parseCompressionYaml(content);
            expect(() => validateCompressionYamlStructure(parsed)).not.toThrow();
            const typed = parseAndValidateCompressionYaml(content);
            expect(Object.keys(typed).length).toBeGreaterThan(0);
            for (const value of Object.values(typed)) {
                expect(typeof value).toBe('string');
            }
        }
    });
    it('handles randomly generated valid YAML structures (property-based sample)', () => {
        for (let sample = 0; sample < 50; sample += 1) {
            const object = randomValidYamlStructure();
            const yaml = stringifyYaml(object);
            const parsed = parseAndValidateCompressionYaml(yaml);
            expect(parsed).toEqual(object);
        }
    });
});
//# sourceMappingURL=llm-response-schema.test.js.map