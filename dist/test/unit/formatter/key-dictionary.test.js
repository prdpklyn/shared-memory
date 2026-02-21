import { describe, expect, it } from 'vitest';
import { abbreviateKey } from '../../../src/formatter/key-dictionary.js';
describe('abbreviateKey', () => {
    it('abbreviates a mixed key', () => {
        expect(abbreviateKey('configuration_settings')).toBe('cfg_settings');
    });
    it('abbreviates a single known key', () => {
        expect(abbreviateKey('description')).toBe('desc');
    });
    it('passes through unknown segments unchanged', () => {
        expect(abbreviateKey('unknown_word')).toBe('unknown_word');
    });
    it('abbreviates multiple known segments', () => {
        expect(abbreviateKey('database_configuration')).toBe('db_cfg');
    });
    it('returns empty string for empty key', () => {
        expect(abbreviateKey('')).toBe('');
    });
    it('leaves already abbreviated keys unchanged', () => {
        expect(abbreviateKey('desc')).toBe('desc');
    });
});
//# sourceMappingURL=key-dictionary.test.js.map