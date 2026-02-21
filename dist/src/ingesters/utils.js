import { parse as parseYaml } from 'yaml';
import { IngesterValidationError } from './errors.js';
export function isPlainRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function cloneUnknown(value) {
    if (Array.isArray(value)) {
        return value.map((item) => cloneUnknown(item));
    }
    if (isPlainRecord(value)) {
        const clone = {};
        for (const [key, nested] of Object.entries(value)) {
            clone[key] = cloneUnknown(nested);
        }
        return clone;
    }
    return value;
}
export function deepMergeRecords(base, overrides) {
    const merged = {};
    for (const [key, value] of Object.entries(base)) {
        merged[key] = cloneUnknown(value);
    }
    for (const [key, overrideValue] of Object.entries(overrides)) {
        const currentValue = merged[key];
        if (isPlainRecord(currentValue) && isPlainRecord(overrideValue)) {
            merged[key] = deepMergeRecords(currentValue, overrideValue);
            continue;
        }
        merged[key] = cloneUnknown(overrideValue);
    }
    return merged;
}
export function parseYamlRecord(content, field = 'content') {
    let parsed;
    try {
        parsed = parseYaml(content);
    }
    catch (error) {
        throw new IngesterValidationError(`Invalid YAML in existing ${field}.`, field, { cause: error });
    }
    if (!isPlainRecord(parsed)) {
        throw new IngesterValidationError(`Expected ${field} YAML to deserialize into an object.`, field);
    }
    return parsed;
}
export function mergeChunkContentRecords(chunks) {
    let merged = {};
    for (const chunk of chunks) {
        const parsed = parseYamlRecord(chunk.content, `chunk ${chunk.id}`);
        merged = deepMergeRecords(merged, parsed);
    }
    return merged;
}
export function assertNonEmptyString(value, field) {
    const normalized = value.trim();
    if (normalized.length === 0) {
        throw new IngesterValidationError(`${field} must be a non-empty string.`, field);
    }
    return normalized;
}
export function normalizeWhitespace(value) {
    return value.replace(/\s+/g, ' ').trim();
}
export function assertNonEmptyRecord(value, field) {
    if (Object.keys(value).length === 0) {
        throw new IngesterValidationError(`${field} must include at least one field.`, field);
    }
    return value;
}
//# sourceMappingURL=utils.js.map