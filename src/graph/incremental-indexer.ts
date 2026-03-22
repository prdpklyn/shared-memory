import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, extname, join, normalize, relative, resolve } from 'node:path';

import { GraphStore, type GraphEdgeRecord, type GraphNodeRecord } from './graph-store.js';
import {
  detectGraphLanguage,
  isSupportedGraphFile,
  parseGraphFile,
  type ParsedGraphFile
} from './parser.js';

export interface GraphIndexSummary {
  indexedFileCount: number;
  edgeCount: number;
  lastIndexedAt: string | null;
  changed: boolean;
}

type IncrementalGraphIndexerOptions = {
  projectRoot: string;
  graphStore: GraphStore;
  ignoredDirectories?: string[];
  maxFileBytes?: number;
  nowProvider?: () => Date;
};

const DEFAULT_IGNORED_DIRECTORIES = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  'data',
  '.next'
]);

const DEFAULT_MAX_FILE_BYTES = 200_000;

function normalizeRelativePath(projectRoot: string, filePath: string): string {
  const absolute = resolve(projectRoot, filePath);
  const rel = relative(projectRoot, absolute);
  return normalize(rel).replace(/\\/g, '/');
}

function buildFileNodeId(filePath: string): string {
  return `file:${filePath}`;
}

function buildEdgeId(sourceId: string, targetId: string): string {
  return `${sourceId}:imports:${targetId}`;
}

function candidateImportPaths(basePath: string, extension: string): string[] {
  const candidates = new Set<string>();
  candidates.add(basePath);

  const jsLikeExtensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
  const pythonLikeExtensions = ['.py'];

  if (extension === '.py') {
    candidates.add(`${basePath}.py`);
    candidates.add(`${basePath}/__init__.py`);
  } else if (jsLikeExtensions.includes(extension)) {
    for (const candidateExtension of jsLikeExtensions) {
      candidates.add(`${basePath}${candidateExtension}`);
      candidates.add(`${basePath}/index${candidateExtension}`);
    }
  } else {
    for (const candidateExtension of [...jsLikeExtensions, ...pythonLikeExtensions, '.go', '.rs']) {
      candidates.add(`${basePath}${candidateExtension}`);
    }
  }

  return [...candidates];
}

function resolveImportTarget(
  sourceFilePath: string,
  rawImport: string,
  knownFiles: Set<string>
): string | null {
  const extension = extname(sourceFilePath).toLowerCase();

  if (rawImport.startsWith('.')) {
    const importerDirectory = dirname(sourceFilePath);
    const base = normalize(join(importerDirectory, rawImport)).replace(/\\/g, '/');
    for (const candidate of candidateImportPaths(base, extension)) {
      if (knownFiles.has(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  if (extension === '.py') {
    const relativeModule = rawImport.replace(/\./g, '/');
    for (const candidate of candidateImportPaths(relativeModule, extension)) {
      if (knownFiles.has(candidate)) {
        return candidate;
      }
    }
  }

  if (extension === '.rs' && rawImport.startsWith('crate::')) {
    const relativeModule = rawImport.replace(/^crate::/, '').replace(/::/g, '/');
    const moduleCandidates = [
      relativeModule,
      relativeModule.split('/').slice(0, -1).join('/')
    ].filter((candidate) => candidate.length > 0);

    for (const moduleCandidate of moduleCandidates) {
      for (const candidate of candidateImportPaths(`src/${moduleCandidate}`, extension)) {
        if (knownFiles.has(candidate)) {
          return candidate;
        }
      }
    }
  }

  return null;
}

function computePageRank(
  nodes: readonly string[],
  edges: readonly GraphEdgeRecord[],
  iterations = 20,
  damping = 0.85
): Map<string, number> {
  if (nodes.length === 0) {
    return new Map();
  }

  const outgoing = new Map<string, string[]>();
  for (const node of nodes) {
    outgoing.set(node, []);
  }

  for (const edge of edges) {
    const targets = outgoing.get(edge.sourceId) ?? [];
    targets.push(edge.targetId);
    outgoing.set(edge.sourceId, targets);
  }

  let ranks = new Map(nodes.map((node) => [node, 1 / nodes.length]));
  const baseRank = (1 - damping) / nodes.length;

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const next = new Map(nodes.map((node) => [node, baseRank]));

    for (const node of nodes) {
      const targets = outgoing.get(node) ?? [];
      const currentRank = ranks.get(node) ?? 0;
      if (targets.length === 0) {
        const share = (damping * currentRank) / nodes.length;
        for (const target of nodes) {
          next.set(target, (next.get(target) ?? 0) + share);
        }
        continue;
      }

      const share = (damping * currentRank) / targets.length;
      for (const target of targets) {
        next.set(target, (next.get(target) ?? 0) + share);
      }
    }

    ranks = next;
  }

  const values = [...ranks.values()];
  const min = Math.min(...values);
  const max = Math.max(...values);

  if (max === min) {
    return new Map(nodes.map((node) => [node, 1]));
  }

  return new Map(
    [...ranks.entries()].map(([node, value]) => [node, (value - min) / (max - min)])
  );
}

export class IncrementalGraphIndexer {
  private readonly projectRoot: string;
  private readonly graphStore: GraphStore;
  private readonly ignoredDirectories: Set<string>;
  private readonly maxFileBytes: number;
  private readonly nowProvider: () => Date;
  private readonly snapshots = new Map<string, ParsedGraphFile>();

  private lastIndexedAt: string | null = null;
  private dirtyAll = true;
  private readonly dirtyFiles = new Set<string>();
  private inFlight: Promise<GraphIndexSummary> | null = null;

  public constructor(options: IncrementalGraphIndexerOptions) {
    this.projectRoot = resolve(options.projectRoot);
    this.graphStore = options.graphStore;
    this.ignoredDirectories = new Set(options.ignoredDirectories ?? DEFAULT_IGNORED_DIRECTORIES);
    this.maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
    this.nowProvider = options.nowProvider ?? (() => new Date());
  }

  public markDirty(filePaths?: readonly string[]): void {
    if (!filePaths || filePaths.length === 0) {
      this.dirtyAll = true;
      return;
    }

    for (const filePath of filePaths) {
      const relativePath = normalizeRelativePath(this.projectRoot, filePath);
      if (isSupportedGraphFile(relativePath)) {
        this.dirtyFiles.add(relativePath);
      }
    }
  }

  public async ensureIndexed(): Promise<GraphIndexSummary> {
    if (!this.dirtyAll && this.dirtyFiles.size === 0 && this.lastIndexedAt !== null) {
      return {
        indexedFileCount: this.graphStore.countNodes(),
        edgeCount: this.graphStore.countEdges(),
        lastIndexedAt: this.lastIndexedAt,
        changed: false
      };
    }

    if (this.inFlight) {
      return this.inFlight;
    }

    this.inFlight = this.rebuild().finally(() => {
      this.inFlight = null;
    });

    return this.inFlight;
  }

  private async rebuild(): Promise<GraphIndexSummary> {
    const discoveredFiles = await this.walkProjectFiles(this.projectRoot);
    const nextPaths = new Set(discoveredFiles);
    let changed = this.dirtyAll;

    for (const filePath of discoveredFiles) {
      const absolutePath = join(this.projectRoot, filePath);
      const content = await readFile(absolutePath, 'utf8');
      const parsed = parseGraphFile(filePath, content);
      const previous = this.snapshots.get(filePath);

      if (!previous || previous.contentHash !== parsed.contentHash || this.dirtyFiles.has(filePath)) {
        this.snapshots.set(filePath, parsed);
        changed = true;
      }
    }

    for (const existingPath of [...this.snapshots.keys()]) {
      if (!nextPaths.has(existingPath)) {
        this.snapshots.delete(existingPath);
        changed = true;
      }
    }

    if (!changed && this.lastIndexedAt !== null) {
      this.dirtyAll = false;
      this.dirtyFiles.clear();
      return {
        indexedFileCount: this.graphStore.countNodes(),
        edgeCount: this.graphStore.countEdges(),
        lastIndexedAt: this.lastIndexedAt,
        changed: false
      };
    }

    const now = this.nowProvider().toISOString();
    const knownFiles = new Set(this.snapshots.keys());
    const edges: GraphEdgeRecord[] = [];

    for (const snapshot of this.snapshots.values()) {
      const sourceId = buildFileNodeId(snapshot.filePath);
      const targets = new Set<string>();
      for (const rawImport of snapshot.rawImports) {
        const target = resolveImportTarget(snapshot.filePath, rawImport, knownFiles);
        if (target && target !== snapshot.filePath) {
          targets.add(target);
        }
      }

      for (const targetPath of targets) {
        const targetId = buildFileNodeId(targetPath);
        edges.push({
          id: buildEdgeId(sourceId, targetId),
          sourceId,
          targetId,
          edgeType: 'imports',
          weight: 1,
          createdAt: now
        });
      }
    }

    const nodeIds = [...this.snapshots.keys()].map(buildFileNodeId);
    const ranks = computePageRank(nodeIds, edges);
    const nodes: GraphNodeRecord[] = [...this.snapshots.values()].map((snapshot) => ({
      id: buildFileNodeId(snapshot.filePath),
      nodeType: 'file',
      name: basename(snapshot.filePath),
      filePath: snapshot.filePath,
      language: detectGraphLanguage(snapshot.filePath),
      symbols: snapshot.symbols,
      contentHash: snapshot.contentHash,
      searchText: snapshot.searchText,
      graphRank: ranks.get(buildFileNodeId(snapshot.filePath)) ?? 0,
      createdAt: now,
      updatedAt: now
    }));

    this.graphStore.replaceFileGraph(nodes, edges);
    this.lastIndexedAt = now;
    this.dirtyAll = false;
    this.dirtyFiles.clear();

    return {
      indexedFileCount: nodes.length,
      edgeCount: edges.length,
      lastIndexedAt: now,
      changed: true
    };
  }

  private async walkProjectFiles(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true });
    const files: string[] = [];

    for (const entry of entries) {
      const absolutePath = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (this.ignoredDirectories.has(entry.name)) {
          continue;
        }
        files.push(...await this.walkProjectFiles(absolutePath));
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      const relativePath = normalizeRelativePath(this.projectRoot, absolutePath);
      if (!isSupportedGraphFile(relativePath)) {
        continue;
      }

      const content = await readFile(absolutePath, 'utf8');
      if (Buffer.byteLength(content, 'utf8') > this.maxFileBytes) {
        continue;
      }

      files.push(relativePath);
    }

    files.sort((left, right) => left.localeCompare(right));
    return files;
  }
}
