import { describe, expect, it } from 'vitest';
import { fromTOON, isUniformArray, toTOON } from '../../../src/formatter/toon-converter.js';
describe('toon-converter', () => {
    it('round-trips 5 representative inputs', () => {
        const cases = [
            [
                { a: 1, b: 'x' },
                { a: 2, b: 'y' }
            ],
            [{ only: 'single-row' }],
            [
                { name: 'one' },
                { name: 'two' }
            ],
            [
                { enabled: true, archived: false, notes: null },
                { enabled: false, archived: true, notes: null }
            ],
            [
                { value: 'a | b', label: 'pipe' },
                { value: 'x|y', label: 'tight' }
            ]
        ];
        for (const input of cases) {
            expect(fromTOON(toTOON(input))).toEqual(input);
        }
    });
    it('detects uniform arrays correctly', () => {
        expect(isUniformArray([
            { a: 1, b: 'x' },
            { a: 2, b: 'y' }
        ])).toBe(true);
        expect(isUniformArray([
            { a: 1, b: 'x' },
            { a: 2 }
        ])).toBe(false);
        expect(isUniformArray([
            { a: { nested: true }, b: 'x' },
            { a: { nested: false }, b: 'y' }
        ])).toBe(false);
        expect(isUniformArray([])).toBe(false);
        expect(isUniformArray(['x'])).toBe(false);
        expect(isUniformArray([
            { a: 1 },
            'not-an-object'
        ])).toBe(false);
        expect(isUniformArray([
            { a: 1 },
            { b: 2 }
        ])).toBe(false);
    });
    it('includes cardinality by default', () => {
        const toon = toTOON([
            { col: 'a' },
            { col: 'b' },
            { col: 'c' }
        ]);
        expect(toon).toContain('(3)');
    });
    it('escapes and restores pipe characters in values', () => {
        const input = [{ value: 'a | b' }];
        const toon = toTOON(input);
        expect(toon).toContain('a \\| b');
        expect(fromTOON(toon)).toEqual(input);
    });
    it('handles single column, single row, boolean, and null values', () => {
        const input = [{ enabled: true, note: null }];
        const toon = toTOON(input);
        expect(fromTOON(toon)).toEqual(input);
    });
    it('handles non-cardinality headers and ignores empty data rows', () => {
        const input = [{ col: 'one' }, { col: 'two' }];
        const toon = toTOON(input, { cardinality: false });
        expect(toon.split('\n')[0]).toBe('[col]');
        expect(fromTOON(`${toon}\n`)).toEqual(input);
    });
    it('returns an empty array for invalid TOON headers', () => {
        expect(fromTOON('not-a-header\nvalue')).toEqual([]);
        expect(fromTOON('[ ] (2)\na')).toEqual([]);
        expect(fromTOON('   ')).toEqual([]);
    });
    it('handles empty TOON rows and empty source arrays', () => {
        expect(toTOON([])).toBe('');
        expect(fromTOON('[col] (2)\none\n\n two ')).toEqual([
            { col: 'one' },
            { col: 'two' }
        ]);
    });
    it('preserves trailing backslashes in cell parsing', () => {
        const toon = ['[path] (1)', 'folder\\\\'].join('\n');
        expect(fromTOON(toon)).toEqual([{ path: 'folder\\' }]);
    });
});
//# sourceMappingURL=toon-converter.test.js.map