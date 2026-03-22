import { describe, expect, it } from 'vitest';

import { ClaudeMdAdapter } from '../../../../src/pipeline/conventions/claude-md-adapter.js';
import { CodexMdAdapter } from '../../../../src/pipeline/conventions/codex-md-adapter.js';
import { CursorrulesAdapter } from '../../../../src/pipeline/conventions/cursorrules-adapter.js';
import { GenericAdapter } from '../../../../src/pipeline/conventions/generic-adapter.js';

describe('convention adapters', () => {
  it('matches the expected file families', () => {
    const claude = new ClaudeMdAdapter();
    const codex = new CodexMdAdapter();
    const cursor = new CursorrulesAdapter();
    const generic = new GenericAdapter();

    expect(claude.matches('CLAUDE.md')).toBe(true);
    expect(claude.matches('AGENTS.md')).toBe(true);
    expect(codex.matches('CODEX.md')).toBe(true);
    expect(codex.matches('PROJECT_CONTEXT.md')).toBe(true);
    expect(cursor.matches('.cursorrules')).toBe(true);
    expect(cursor.matches('.clinerules')).toBe(true);
    expect(cursor.matches('.cursor/rules/auth.mdc')).toBe(true);
    expect(generic.matches('.github/copilot-instructions.md')).toBe(true);
    expect(generic.matches('memory.md')).toBe(true);
  });

  it('parses markdown and plaintext conventions through the adapters', () => {
    const cursor = new CursorrulesAdapter();
    const generic = new GenericAdapter();

    expect(
      cursor.parse('# Rules\nNever skip tests.\n', '.cursor/rules/auth.mdc')[0]?.kind
    ).toBe('constraint');
    expect(
      generic.parse('Prefer small helpers.\n\nBackground context.\n', 'memory.md').length
    ).toBeGreaterThanOrEqual(2);
  });
});
