function isPrimitive(value) {
    return value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}
function isPlainRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function encodeCellValue(value) {
    const serialized = isPrimitive(value) ? String(value ?? 'null') : JSON.stringify(value);
    const normalized = (serialized ?? '').trim();
    return normalized.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
}
function splitEscapedPipes(line) {
    const cells = [];
    let current = '';
    let escaping = false;
    for (const character of line) {
        if (escaping) {
            current += character;
            escaping = false;
            continue;
        }
        if (character === '\\') {
            escaping = true;
            continue;
        }
        if (character === '|') {
            cells.push(current.trim());
            current = '';
            continue;
        }
        current += character;
    }
    if (escaping) {
        current += '\\';
    }
    cells.push(current.trim());
    return cells;
}
function parseCellValue(cell) {
    if (cell === 'null') {
        return null;
    }
    if (cell === 'true') {
        return true;
    }
    if (cell === 'false') {
        return false;
    }
    if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(cell)) {
        return Number(cell);
    }
    return cell;
}
export function isUniformArray(data) {
    if (data.length === 0) {
        return false;
    }
    const [first] = data;
    if (!isPlainRecord(first)) {
        return false;
    }
    const baseKeys = Object.keys(first);
    const baseKeySet = new Set(baseKeys);
    for (const row of data) {
        if (!isPlainRecord(row)) {
            return false;
        }
        const rowKeys = Object.keys(row);
        if (rowKeys.length !== baseKeys.length) {
            return false;
        }
        for (const key of rowKeys) {
            if (!baseKeySet.has(key)) {
                return false;
            }
            if (!isPrimitive(row[key])) {
                return false;
            }
        }
    }
    return true;
}
export function toTOON(data, options = { cardinality: true }) {
    if (data.length === 0) {
        return '';
    }
    const keys = Object.keys(data[0] ?? {});
    const includeCardinality = options.cardinality ?? true;
    const header = includeCardinality ? `[${keys.join(', ')}] (${data.length})` : `[${keys.join(', ')}]`;
    const rows = data.map((row) => keys.map((key) => encodeCellValue(row[key])).join(' | '));
    return [header, ...rows].join('\n');
}
export function fromTOON(toon) {
    const normalized = toon.trimEnd();
    if (normalized.trim().length === 0) {
        return [];
    }
    const lines = normalized.split(/\r?\n/);
    const header = lines[0]?.trim() ?? '';
    const headerMatch = header.match(/^\[(.*)\](?:\s+\((\d+)\))?$/);
    if (!headerMatch) {
        return [];
    }
    const rawKeyList = headerMatch[1] ?? '';
    const keys = rawKeyList
        .split(',')
        .map((key) => key.trim())
        .filter((key) => key.length > 0);
    if (keys.length === 0) {
        return [];
    }
    const parsedRows = [];
    for (const line of lines.slice(1)) {
        if (line.trim().length === 0) {
            continue;
        }
        const cells = splitEscapedPipes(line);
        const row = {};
        keys.forEach((key, index) => {
            const cell = cells[index];
            row[key] = parseCellValue(cell ?? '');
        });
        parsedRows.push(row);
    }
    return parsedRows;
}
//# sourceMappingURL=toon-converter.js.map