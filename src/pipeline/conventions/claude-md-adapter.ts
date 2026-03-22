import { basename } from 'node:path';

import {
  buildMarkdownConventionChunks,
  type ConventionAdapter,
  type ConventionChunk
} from './adapter-interface.js';

const MATCHED_FILES = new Set(['claude.md', 'agents.md']);

export class ClaudeMdAdapter implements ConventionAdapter {
  public readonly name = 'claude-md';

  public matches(filePath: string): boolean {
    return MATCHED_FILES.has(basename(filePath).toLowerCase());
  }

  public parse(content: string, filePath: string): ConventionChunk[] {
    return buildMarkdownConventionChunks(content, filePath, this.name);
  }
}
