import { basename } from 'node:path';

import {
  buildMarkdownConventionChunks,
  type ConventionAdapter,
  type ConventionChunk
} from './adapter-interface.js';

const MATCHED_FILES = new Set(['codex.md', 'project_context.md', 'session_context.md']);

export class CodexMdAdapter implements ConventionAdapter {
  public readonly name = 'codex-md';

  public matches(filePath: string): boolean {
    return MATCHED_FILES.has(basename(filePath).toLowerCase());
  }

  public parse(content: string, filePath: string): ConventionChunk[] {
    return buildMarkdownConventionChunks(content, filePath, this.name);
  }
}
