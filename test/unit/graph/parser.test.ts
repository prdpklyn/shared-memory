import { describe, expect, it } from 'vitest';

import { detectGraphLanguage, parseGraphFile } from '../../../src/graph/parser.js';

describe('graph parser', () => {
  it('detects language and extracts imports and symbols from TypeScript', () => {
    const parsed = parseGraphFile(
      'src/auth.ts',
      [
        "import { SessionStore } from './session';",
        "export { UserModel } from './user-model';",
        '',
        'export async function authenticateUser() {}',
        'export class AuthController {}'
      ].join('\n')
    );

    expect(detectGraphLanguage('src/auth.ts')).toBe('typescript');
    expect(parsed.rawImports).toEqual(['./session', './user-model']);
    expect(parsed.symbols).toContain('authenticateUser');
    expect(parsed.symbols).toContain('AuthController');
    expect(parsed.searchText).toContain('src/auth.ts');
  });

  it('extracts Python definitions and imports', () => {
    const parsed = parseGraphFile(
      'app/auth.py',
      [
        'from app.session import SessionStore',
        'import app.user_model',
        '',
        'class AuthService:',
        '    pass',
        '',
        'def authenticate_user():',
        '    return True'
      ].join('\n')
    );

    expect(parsed.language).toBe('python');
    expect(parsed.rawImports).toContain('app.session');
    expect(parsed.rawImports).toContain('app.user_model');
    expect(parsed.symbols).toContain('AuthService');
    expect(parsed.symbols).toContain('authenticate_user');
  });
});
