import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CompressionError, parseAndValidateCompressionYaml } from '../../src/compression/llm-client.js';
const MALFORMED_FIXTURES = [
    'malformed-response.txt',
    'truncated-response.yaml',
    'empty-response.txt'
];
function loadFixture(filename) {
    return readFileSync(path.join(process.cwd(), 'test', 'fixtures', 'compression', filename), 'utf8');
}
describe('malformed LLM response contract', () => {
    it('routes malformed fixtures through compression error handling', () => {
        for (const fixture of MALFORMED_FIXTURES) {
            const content = loadFixture(fixture);
            expect(() => parseAndValidateCompressionYaml(content)).toThrow(CompressionError);
        }
    });
});
//# sourceMappingURL=malformed-response.test.js.map