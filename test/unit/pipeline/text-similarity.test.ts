import { describe, expect, it } from 'vitest';

import {
  dedupeStrings,
  lexicalOverlapScore,
  normalizeSearchText,
  tokenizeText
} from '../../../src/pipeline/text-similarity.js';

describe('text similarity helpers', () => {
  it('normalizes token boundaries and tokenizes camelCase and paths', () => {
    expect(normalizeSearchText('AuthService/src-path')).toBe('auth service src path');
    expect(tokenizeText('AuthService/src-path')).toEqual(['auth', 'service', 'src', 'path']);
  });

  it('returns zero when either side has no usable tokens and scores overlap with f1-like weighting', () => {
    expect(lexicalOverlapScore('', 'anything')).toBe(0);
    expect(lexicalOverlapScore('auth tests', '')).toBe(0);
    expect(lexicalOverlapScore('auth tests', 'auth middleware tests')).toBeGreaterThan(0.7);
  });

  it('deduplicates trimmed strings', () => {
    expect(dedupeStrings([' auth ', 'auth', '', 'tests'])).toEqual(['auth', 'tests']);
  });
});
