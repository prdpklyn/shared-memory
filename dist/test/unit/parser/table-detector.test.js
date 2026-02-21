import { beforeEach, describe, expect, it, vi } from 'vitest';
const { toTOONMock } = vi.hoisted(() => ({
    toTOONMock: vi.fn()
}));
vi.mock('../../../src/formatter/toon-converter.js', () => ({
    toTOON: toTOONMock
}));
import { detectTables, tableToTOON } from '../../../src/parser/table-detector.js';
describe('detectTables', () => {
    beforeEach(() => {
        toTOONMock.mockReset();
        toTOONMock.mockReturnValue('TOON_MOCK_OUTPUT');
    });
    it('detects and parses standard markdown tables', () => {
        const content = [
            '| Name | Role |',
            '| ---- | ---- |',
            '| Alice | Architect |',
            '| Bob | Engineer |'
        ].join('\n');
        const tables = detectTables(content);
        expect(tables).toHaveLength(1);
        const table = tables[0];
        expect(table).toBeDefined();
        if (!table) {
            return;
        }
        expect(table.source).toBe('markdown');
        expect(table.headers).toEqual(['Name', 'Role']);
        expect(table.rows).toEqual([
            ['Alice', 'Architect'],
            ['Bob', 'Engineer']
        ]);
    });
    it('rejects markdown tables with inconsistent row widths', () => {
        const content = [
            '| Name | Role |',
            '| ---- | ---- |',
            '| Alice | Architect |',
            '| Bob |'
        ].join('\n');
        expect(detectTables(content)).toEqual([]);
    });
    it('detects key-value blocks with at least three rows', () => {
        const content = ['Name: Alice', 'Role: Architect', 'Location: Remote'].join('\n');
        const tables = detectTables(content);
        expect(tables).toHaveLength(1);
        expect(tables[0]).toMatchObject({
            source: 'kv_pairs',
            headers: ['Property', 'Value'],
            rows: [
                ['Name', 'Alice'],
                ['Role', 'Architect'],
                ['Location', 'Remote']
            ]
        });
    });
    it('detects structured bullet lists with a consistent delimiter', () => {
        const content = [
            '- Name: Alice',
            '- Role: Architect',
            '- Team: Platform'
        ].join('\n');
        const tables = detectTables(content);
        expect(tables).toHaveLength(1);
        expect(tables[0]).toMatchObject({
            source: 'bullets',
            headers: ['Property', 'Value'],
            rows: [
                ['Name', 'Alice'],
                ['Role', 'Architect'],
                ['Team', 'Platform']
            ]
        });
    });
    it('detects definition-list style rows', () => {
        const content = [
            '**Name**: Alice',
            '**Role**: Architect',
            '**Team**: Platform'
        ].join('\n');
        const tables = detectTables(content);
        expect(tables).toHaveLength(1);
        expect(tables[0]).toMatchObject({
            source: 'definitions',
            headers: ['Term', 'Definition'],
            rows: [
                ['Name', 'Alice'],
                ['Role', 'Architect'],
                ['Team', 'Platform']
            ]
        });
    });
    it('does not detect non-uniform bullet styles as a table', () => {
        const content = [
            '- Name: Alice',
            '* Role - Architect',
            '- Team=Platform'
        ].join('\n');
        expect(detectTables(content)).toEqual([]);
    });
    it('does not detect tables when there are fewer than three key-value rows', () => {
        const content = ['Name: Alice', 'Role: Architect'].join('\n');
        expect(detectTables(content)).toEqual([]);
    });
    it('ignores table-like content inside fenced code blocks', () => {
        const content = [
            '```md',
            '| Name | Role |',
            '| ---- | ---- |',
            '| Alice | Architect |',
            '',
            'Name: Alice',
            'Role: Architect',
            'Team: Platform',
            '```'
        ].join('\n');
        expect(detectTables(content)).toEqual([]);
    });
    it('returns empty for blank content and malformed markdown separators', () => {
        expect(detectTables('   \n')).toEqual([]);
        const malformedMarkdown = [
            '| Name | Role |',
            '| -- | --- |',
            '| Alice | Architect |',
            '| Bob | Engineer |'
        ].join('\n');
        expect(detectTables(malformedMarkdown)).toEqual([]);
    });
    it('ignores too-short markdown table blocks', () => {
        const content = ['| Name | Role |', '| ---- | ---- |'].join('\n');
        expect(detectTables(content)).toEqual([]);
    });
    it('stops markdown table block parsing at non-table lines', () => {
        const content = [
            '| Name | Role |',
            '| ---- | ---- |',
            '| Alice | Architect |',
            'plain text delimiter',
            '| Team | Owner |',
            '| ---- | ---- |',
            '| Platform | Ops |'
        ].join('\n');
        const tables = detectTables(content);
        expect(tables).toHaveLength(2);
        expect(tables[0]?.source).toBe('markdown');
        expect(tables[1]?.source).toBe('markdown');
    });
    it('rejects valid-looking bullet rows when delimiters are mixed', () => {
        const content = [
            '- Name: Alice',
            '- Role = Architect',
            '- Team - Platform'
        ].join('\n');
        expect(detectTables(content)).toEqual([]);
    });
    it('rejects key-value rows with empty values and resumes after block breaks', () => {
        const content = [
            'Name: Alice',
            'Role: Architect',
            'Team: Platform',
            '---',
            'Invalid:   ',
            'Service: Memory',
            'Status: Active',
            'Owner: Platform'
        ].join('\n');
        const tables = detectTables(content);
        expect(tables).toHaveLength(2);
        expect(tables[0]?.source).toBe('kv_pairs');
        expect(tables[1]?.source).toBe('kv_pairs');
    });
    it('returns empty when content contains only fenced blocks', () => {
        const content = ['```md', '| Name | Role |', '| --- | --- |', '| A | B |', '```'].join('\n');
        expect(detectTables(content)).toEqual([]);
    });
    it('ignores malformed definition rows and short definition blocks', () => {
        const content = [
            '**Name**: Alice',
            '**Role**:',
            '**Team**: Platform'
        ].join('\n');
        expect(detectTables(content)).toEqual([]);
    });
    it('breaks definition blocks on invalid rows', () => {
        const content = [
            '**Name**: Alice',
            '**Role**: Architect',
            '** **: Invalid',
            '**Team**: Platform'
        ].join('\n');
        expect(detectTables(content)).toEqual([]);
    });
    it('rejects bullet blocks with empty values', () => {
        const content = ['- Name: Alice', '- Role:   ', '- Team: Platform'].join('\n');
        expect(detectTables(content)).toEqual([]);
    });
    it('rejects bullet rows with empty keys', () => {
        const content = ['- Name: Alice', '- : Owner', '- Team: Platform'].join('\n');
        expect(detectTables(content)).toEqual([]);
    });
});
describe('tableToTOON', () => {
    beforeEach(() => {
        toTOONMock.mockReset();
        toTOONMock.mockReturnValue('TOON_MOCK_OUTPUT');
    });
    it('converts uniform detected tables by delegating to formatter toTOON', () => {
        const table = {
            headers: ['Name', 'Role'],
            rows: [
                ['Alice', 'Architect'],
                ['Bob', 'Engineer']
            ],
            source: 'markdown'
        };
        const output = tableToTOON(table);
        expect(output).toBe('TOON_MOCK_OUTPUT');
        expect(toTOONMock).toHaveBeenCalledTimes(1);
        expect(toTOONMock).toHaveBeenCalledWith([
            { Name: 'Alice', Role: 'Architect' },
            { Name: 'Bob', Role: 'Engineer' }
        ], { cardinality: false });
    });
    it('skips blank headers when mapping rows to records', () => {
        const table = {
            headers: ['Name', '', 'Role'],
            rows: [['Alice', 'ignored', 'Architect']],
            source: 'markdown'
        };
        tableToTOON(table);
        expect(toTOONMock).toHaveBeenCalledWith([{ Name: 'Alice', Role: 'Architect' }], { cardinality: false });
    });
});
//# sourceMappingURL=table-detector.test.js.map