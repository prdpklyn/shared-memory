import YAML from 'yaml';
import { describe, expect, it } from 'vitest';
import { abbreviateKeys, formatForStorage, serializeYAML } from '../../../src/formatter/memory-formatter.js';
describe('memory-formatter', () => {
    it('abbreviateKeys changes keys but leaves values untouched', () => {
        const input = { description: 'a long description' };
        expect(abbreviateKeys(input)).toEqual({ desc: 'a long description' });
    });
    it('abbreviateKeys handles nested objects', () => {
        const input = {
            configuration: {
                database_settings: {
                    maximum_connections: 10
                }
            }
        };
        expect(abbreviateKeys(input)).toEqual({
            cfg: {
                db_settings: {
                    max_connections: 10
                }
            }
        });
    });
    it('does not abbreviate array string values', () => {
        const input = {
            items: ['description', 'configuration']
        };
        expect(abbreviateKeys(input)).toEqual({
            items: ['description', 'configuration']
        });
    });
    it('serializeYAML outputs valid YAML that can be parsed back', () => {
        const input = {
            desc: 'hello',
            count: 2,
            flags: ['a', 'b']
        };
        const serialized = serializeYAML(input);
        expect(YAML.parse(serialized)).toEqual(input);
    });
    it('formatForStorage composes abbreviateKeys and serializeYAML', () => {
        const input = {
            configuration: {
                description: 'natural language value'
            }
        };
        const formatted = formatForStorage(input);
        expect(YAML.parse(formatted)).toEqual({
            cfg: {
                desc: 'natural language value'
            }
        });
    });
});
//# sourceMappingURL=memory-formatter.test.js.map