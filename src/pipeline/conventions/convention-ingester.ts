import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

import type { ConventionAdapter, ConventionChunk } from './adapter-interface.js';
import { normalizeConventionKey } from './adapter-interface.js';
import { ClaudeMdAdapter } from './claude-md-adapter.js';
import { CodexMdAdapter } from './codex-md-adapter.js';
import { CursorrulesAdapter } from './cursorrules-adapter.js';
import { GenericAdapter } from './generic-adapter.js';

type ConventionIngesterOptions = {
  projectRoot: string;
  adapters?: ConventionAdapter[];
};

export type ConventionCollectionSummary = {
  fileCount: number;
  chunkCount: number;
  lastCollectedAt: string | null;
  changed: boolean;
};

export type ConventionCollectionResult = ConventionCollectionSummary & {
  chunks: ConventionChunk[];
};

const IGNORED_DIRECTORIES = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', 'data']);

function priorityRank(priority: ConventionChunk['priority']): number {
  switch (priority) {
    case 'high':
      return 3;
    case 'medium':
      return 2;
    case 'low':
      return 1;
  }
}

export class ConventionIngester {
  private readonly projectRoot: string;
  private readonly adapters: ConventionAdapter[];
  private readonly fileHashes = new Map<string, string>();

  private cachedChunks: ConventionChunk[] | null = null;
  private lastSummary: ConventionCollectionSummary = {
    fileCount: 0,
    chunkCount: 0,
    lastCollectedAt: null,
    changed: false
  };

  public constructor(options: ConventionIngesterOptions) {
    this.projectRoot = resolve(options.projectRoot);
    this.adapters = options.adapters ?? [
      new ClaudeMdAdapter(),
      new CodexMdAdapter(),
      new CursorrulesAdapter(),
      new GenericAdapter()
    ];
  }

  public async collect(): Promise<ConventionChunk[]> {
    const result = await this.collectWithSummary();
    return result.chunks;
  }

  public async collectWithSummary(): Promise<ConventionCollectionResult> {
    const files = await this.findConventionFiles(this.projectRoot);
    const snapshots = await Promise.all(
      files.map(async (absolutePath) => {
        const relativePath = relative(this.projectRoot, absolutePath).replace(/\\/g, '/');
        const content = await readFile(absolutePath, 'utf8');
        const contentHash = createHash('sha1').update(content).digest('hex');

        return {
          absolutePath,
          relativePath,
          content,
          contentHash
        };
      })
    );

    const nextHashes = new Map(
      snapshots.map((snapshot) => [snapshot.relativePath, snapshot.contentHash])
    );
    const changed = this.cachedChunks === null || this.hasSnapshotChanges(nextHashes);

    if (!changed && this.cachedChunks !== null) {
      return {
        ...this.lastSummary,
        changed: false,
        chunks: this.cloneChunks(this.cachedChunks)
      };
    }

    const deduped = new Map<string, ConventionChunk>();

    for (const snapshot of snapshots) {
      const adapter = this.adapters.find((candidate) => candidate.matches(snapshot.relativePath));
      if (!adapter) {
        continue;
      }

      const chunks = adapter.parse(snapshot.content, snapshot.relativePath);

      for (const chunk of chunks) {
        const key = normalizeConventionKey(chunk.content);
        if (key.length === 0) {
          continue;
        }

        const existing = deduped.get(key);
        if (!existing) {
          deduped.set(key, chunk);
          continue;
        }

        deduped.set(key, {
          ...existing,
          sourceFiles: Array.from(new Set([...existing.sourceFiles, ...chunk.sourceFiles])),
          priority: priorityRank(existing.priority) >= priorityRank(chunk.priority)
            ? existing.priority
            : chunk.priority
        });
      }
    }

    const chunks = [...deduped.values()].sort((left, right) => {
      const leftRank = priorityRank(left.priority);
      const rightRank = priorityRank(right.priority);

      if (leftRank === rightRank) {
        return left.filePath.localeCompare(right.filePath);
      }

      return rightRank - leftRank;
    });

    this.fileHashes.clear();
    for (const [filePath, hash] of nextHashes.entries()) {
      this.fileHashes.set(filePath, hash);
    }

    this.cachedChunks = this.cloneChunks(chunks);
    this.lastSummary = {
      fileCount: snapshots.length,
      chunkCount: chunks.length,
      lastCollectedAt: new Date().toISOString(),
      changed: true
    };

    return {
      ...this.lastSummary,
      chunks: this.cloneChunks(chunks)
    };
  }

  public getSummary(): ConventionCollectionSummary {
    return { ...this.lastSummary };
  }

  private async findConventionFiles(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true });
    const files: string[] = [];

    for (const entry of entries) {
      const absolutePath = join(directory, entry.name);

      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name)) {
          continue;
        }

        files.push(...await this.findConventionFiles(absolutePath));
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      const relativePath = relative(this.projectRoot, absolutePath).replace(/\\/g, '/');
      if (this.adapters.some((adapter) => adapter.matches(relativePath))) {
        files.push(absolutePath);
      }
    }

    files.sort((left, right) => left.localeCompare(right));
    return files;
  }

  private hasSnapshotChanges(nextHashes: Map<string, string>): boolean {
    if (nextHashes.size !== this.fileHashes.size) {
      return true;
    }

    for (const [filePath, hash] of nextHashes.entries()) {
      if (this.fileHashes.get(filePath) !== hash) {
        return true;
      }
    }

    return false;
  }

  private cloneChunks(chunks: readonly ConventionChunk[]): ConventionChunk[] {
    return chunks.map((chunk) => ({
      ...chunk,
      sourceFiles: [...chunk.sourceFiles]
    }));
  }
}
