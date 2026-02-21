import { toTOON } from '../formatter/toon-converter.js';
const FENCE_REGEX = /^\s*```/;
const DEFINITION_REGEX = /^\s*\*\*(.+?)\*\*\s*:\s*(.+?)\s*$/;
const BULLET_ROW_REGEX = /^\s*[-*+]\s+(.+)$/;
const KEY_VALUE_REGEX = /^\s*([^:\n][^:]*)\s*:\s*(.+?)\s*$/;
const removeFencedCodeLines = (content) => {
    const lines = content.split(/\r?\n/);
    const visibleLines = [];
    let inFence = false;
    for (const line of lines) {
        if (FENCE_REGEX.test(line)) {
            inFence = !inFence;
            continue;
        }
        if (!inFence) {
            visibleLines.push(line);
        }
    }
    return visibleLines;
};
const parseMarkdownCells = (line) => {
    const trimmed = line.trim();
    /* c8 ignore next */
    if (!trimmed.includes('|')) {
        return [];
    }
    const withoutLeadingPipe = trimmed.startsWith('|')
        ? trimmed.slice(1)
        : trimmed;
    const withoutTrailingPipe = withoutLeadingPipe.endsWith('|')
        ? withoutLeadingPipe.slice(0, -1)
        : withoutLeadingPipe;
    return withoutTrailingPipe.split('|').map((cell) => cell.trim());
};
const isMarkdownSeparatorCell = (cell) => /^:?-{3,}:?$/.test(cell.trim());
const detectMarkdownTables = (lines) => {
    const tables = [];
    let index = 0;
    while (index < lines.length) {
        const line = lines[index] ?? '';
        const trimmed = line.trim();
        if (!trimmed.startsWith('|') || !trimmed.includes('|')) {
            index += 1;
            continue;
        }
        const block = [];
        while (index < lines.length) {
            const candidate = lines[index] ?? '';
            const candidateTrimmed = candidate.trim();
            if (!candidateTrimmed.startsWith('|') || !candidateTrimmed.includes('|')) {
                break;
            }
            block.push(candidate);
            index += 1;
        }
        if (block.length < 3) {
            continue;
        }
        const headers = parseMarkdownCells(block[0] ?? '');
        const separators = parseMarkdownCells(block[1] ?? '');
        if (headers.length < 2 ||
            separators.length !== headers.length ||
            !separators.every(isMarkdownSeparatorCell)) {
            continue;
        }
        const rows = [];
        let validRows = true;
        for (const rowLine of block.slice(2)) {
            const cells = parseMarkdownCells(rowLine);
            if (cells.length !== headers.length) {
                validRows = false;
                break;
            }
            rows.push(cells);
        }
        if (validRows && rows.length > 0) {
            tables.push({
                headers,
                rows,
                source: 'markdown'
            });
        }
    }
    return tables;
};
const parseDefinitionRow = (line) => {
    const match = line.match(DEFINITION_REGEX);
    if (!match) {
        return null;
    }
    const term = match[1]?.trim() ?? '';
    const definition = match[2]?.trim() ?? '';
    if (term.length === 0 || definition.length === 0) {
        return null;
    }
    return [term, definition];
};
const detectDefinitionTables = (lines) => {
    const tables = [];
    let index = 0;
    while (index < lines.length) {
        const row = parseDefinitionRow(lines[index] ?? '');
        if (!row) {
            index += 1;
            continue;
        }
        const rows = [];
        while (index < lines.length) {
            const parsed = parseDefinitionRow(lines[index] ?? '');
            if (!parsed) {
                break;
            }
            rows.push([parsed[0], parsed[1]]);
            index += 1;
        }
        if (rows.length >= 3) {
            tables.push({
                headers: ['Term', 'Definition'],
                rows,
                source: 'definitions'
            });
        }
    }
    return tables;
};
const parseBulletRow = (line) => {
    const bulletMatch = line.match(BULLET_ROW_REGEX);
    if (!bulletMatch) {
        return null;
    }
    const body = bulletMatch[1]?.trim() ?? '';
    const kvMatch = body.match(/^(.+?)\s*([:=-])\s+(.+)$/);
    if (!kvMatch) {
        return null;
    }
    const key = kvMatch[1]?.trim() ?? '';
    const rawDelimiter = kvMatch[2];
    const value = kvMatch[3]?.trim() ?? '';
    /* c8 ignore next */
    if (key.length === 0 || value.length === 0) {
        return null;
    }
    return {
        key,
        value,
        delimiter: rawDelimiter
    };
};
const detectBulletTables = (lines) => {
    const tables = [];
    let index = 0;
    while (index < lines.length) {
        const first = parseBulletRow(lines[index] ?? '');
        if (!first) {
            index += 1;
            continue;
        }
        const block = [];
        while (index < lines.length) {
            const parsed = parseBulletRow(lines[index] ?? '');
            if (!parsed) {
                break;
            }
            block.push(parsed);
            index += 1;
        }
        if (block.length < 3) {
            continue;
        }
        const delimiter = block[0]?.delimiter;
        if (!delimiter || block.some((row) => row.delimiter !== delimiter)) {
            continue;
        }
        tables.push({
            headers: ['Property', 'Value'],
            rows: block.map((row) => [row.key, row.value]),
            source: 'bullets'
        });
    }
    return tables;
};
const parseKeyValueRow = (line) => {
    if (BULLET_ROW_REGEX.test(line) || DEFINITION_REGEX.test(line)) {
        return null;
    }
    const match = line.match(KEY_VALUE_REGEX);
    if (!match) {
        return null;
    }
    const key = match[1]?.trim() ?? '';
    const value = match[2]?.trim() ?? '';
    if (key.length === 0 || value.length === 0) {
        return null;
    }
    return [key, value];
};
const detectKeyValueTables = (lines) => {
    const tables = [];
    let index = 0;
    while (index < lines.length) {
        const first = parseKeyValueRow(lines[index] ?? '');
        if (!first) {
            index += 1;
            continue;
        }
        const rows = [];
        while (index < lines.length) {
            const parsed = parseKeyValueRow(lines[index] ?? '');
            if (!parsed) {
                break;
            }
            rows.push([parsed[0], parsed[1]]);
            index += 1;
        }
        if (rows.length >= 3) {
            tables.push({
                headers: ['Property', 'Value'],
                rows,
                source: 'kv_pairs'
            });
        }
    }
    return tables;
};
export const detectTables = (content) => {
    if (content.trim().length === 0) {
        return [];
    }
    const lines = removeFencedCodeLines(content);
    if (lines.length === 0) {
        return [];
    }
    return [
        ...detectMarkdownTables(lines),
        ...detectDefinitionTables(lines),
        ...detectBulletTables(lines),
        ...detectKeyValueTables(lines)
    ];
};
export const tableToTOON = (table) => {
    const records = table.rows.map((row) => {
        const record = {};
        for (let index = 0; index < table.headers.length; index += 1) {
            const header = table.headers[index];
            if (!header) {
                continue;
            }
            record[header] = row[index] ?? '';
        }
        return record;
    });
    return toTOON(records, { cardinality: false });
};
//# sourceMappingURL=table-detector.js.map