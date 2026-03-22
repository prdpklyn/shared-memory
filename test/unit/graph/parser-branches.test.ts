import { describe, expect, it } from 'vitest';

import { detectGraphLanguage, isSupportedGraphFile, parseGraphFile } from '../../../src/graph/parser.js';

describe('graph parser branch coverage', () => {
  it('handles Go and Rust files and reports unsupported extensions', () => {
    const go = parseGraphFile(
      'pkg/auth.go',
      [
        'import "repo/session"',
        '',
        'type AuthService struct {}',
        'func Authenticate() {}'
      ].join('\n')
    );
    const rust = parseGraphFile(
      'src/auth.rs',
      [
        'use crate::session::SessionStore;',
        '',
        'pub struct AuthService;',
        'pub fn authenticate() {}'
      ].join('\n')
    );

    expect(go.language).toBe('go');
    expect(go.rawImports).toContain('repo/session');
    expect(go.symbols).toContain('AuthService');
    expect(go.symbols).toContain('Authenticate');

    expect(rust.language).toBe('rust');
    expect(rust.rawImports).toContain('crate::session::SessionStore');
    expect(rust.symbols).toContain('AuthService');
    expect(rust.symbols).toContain('authenticate');

    expect(detectGraphLanguage('README.md')).toBe('unknown');
    expect(isSupportedGraphFile('README.md')).toBe(false);
  });

  it('covers JavaScript import variants and unknown-file fallbacks', () => {
    const javascript = parseGraphFile(
      'src/view.jsx',
      [
        "const lib = require('./lib');",
        "import('./dynamic');",
        'class View {}'
      ].join('\n')
    );
    const unknown = parseGraphFile('notes.txt', 'plain text');

    expect(javascript.language).toBe('javascript');
    expect(javascript.rawImports).toContain('./lib');
    expect(javascript.rawImports).toContain('./dynamic');
    expect(javascript.symbols).toContain('View');

    expect(unknown.language).toBe('unknown');
    expect(unknown.rawImports).toEqual([]);
    expect(unknown.symbols).toEqual([]);
  });
});
