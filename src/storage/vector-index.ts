import type Database from 'better-sqlite3';

type SearchResult = {
  id: string;
  distance: number;
};

type VssSearchRow = {
  rowid: number;
  distance: number;
};

type VectorIndexConfig = {
  dimensions: number;
  rebuildAfterBatchSize: number;
};

function cosineDistance(left: readonly number[], right: readonly number[]): number {
  let dot = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;

  for (let index = 0; index < left.length; index += 1) {
    const leftValue = left[index];
    const rightValue = right[index];
    if (leftValue === undefined || rightValue === undefined) {
      continue;
    }

    dot += leftValue * rightValue;
    leftMagnitude += leftValue * leftValue;
    rightMagnitude += rightValue * rightValue;
  }

  if (leftMagnitude === 0 || rightMagnitude === 0) {
    return 1;
  }

  const similarity = dot / (Math.sqrt(leftMagnitude) * Math.sqrt(rightMagnitude));
  return 1 - similarity;
}

export class VectorIndex {
  private readonly db: Database.Database;
  private readonly config: VectorIndexConfig;
  private readonly embeddings = new Map<string, number[]>();
  private readonly rowIdById = new Map<string, number>();
  private readonly idByRowId = new Map<number, string>();

  private nextRowId = 1;
  private insertsSinceRebuild = 0;
  private vssEnabled: boolean;

  public constructor(db: Database.Database, config: VectorIndexConfig) {
    this.db = db;
    this.config = config;
    this.vssEnabled = this.detectVssAvailability();
  }

  public upsert(id: string, embedding: number[]): void {
    this.assertDimensions(embedding);

    let rowId = this.rowIdById.get(id);
    if (rowId === undefined) {
      rowId = this.nextRowId;
      this.nextRowId += 1;
      this.rowIdById.set(id, rowId);
      this.idByRowId.set(rowId, id);
    }

    const vector = [...embedding];
    this.embeddings.set(id, vector);
    this.upsertVssVector(rowId, vector);
    this.insertsSinceRebuild += 1;
  }

  public search(queryEmbedding: number[], topK: number): SearchResult[] {
    this.assertDimensions(queryEmbedding);

    if (topK <= 0 || this.embeddings.size === 0) {
      return [];
    }

    const vssResults = this.searchVss(queryEmbedding, topK);
    if (vssResults.length > 0) {
      return vssResults;
    }

    return this.searchFallback(queryEmbedding, topK);
  }

  public getEmbedding(id: string): number[] | null {
    const embedding = this.embeddings.get(id);
    return embedding ? [...embedding] : null;
  }

  public remove(id: string): void {
    const rowId = this.rowIdById.get(id);
    if (rowId !== undefined) {
      this.removeVssVector(rowId);
      this.rowIdById.delete(id);
      this.idByRowId.delete(rowId);
    }

    this.embeddings.delete(id);
  }

  public rebuild(): void {
    if (this.vssEnabled) {
      try {
        this.db.prepare(`DELETE FROM vss_chunks`).run();
        for (const [id, embedding] of this.embeddings.entries()) {
          const rowId = this.rowIdById.get(id);
          if (rowId === undefined) {
            continue;
          }

          const vectorJson = JSON.stringify(embedding);
          this.db.prepare(`INSERT INTO vss_chunks(rowid, embedding) VALUES (?, json(?))`).run(
            rowId,
            vectorJson
          );
        }
      } catch {
        this.vssEnabled = false;
      }
    }

    this.insertsSinceRebuild = 0;
  }

  public count(): number {
    return this.embeddings.size;
  }

  public needsRebuild(): boolean {
    return this.insertsSinceRebuild > this.config.rebuildAfterBatchSize;
  }

  /* c8 ignore start */
  private detectVssAvailability(): boolean {
    try {
      const row = this.db
        .prepare<[string, string], { name: string }>(
          `
          SELECT name
          FROM sqlite_master
          WHERE type = ?
            AND name = ?
          `
        )
        .get('table', 'vss_chunks');

      if (!row) {
        return false;
      }

      this.db.prepare(`SELECT rowid FROM vss_chunks LIMIT 0`).all();
      return true;
    } catch {
      return false;
    }
  }

  private searchVss(queryEmbedding: number[], topK: number): SearchResult[] {
    if (!this.vssEnabled) {
      return [];
    }

    try {
      const vectorJson = JSON.stringify(queryEmbedding);
      const rows = this.db
        .prepare<[string, number, number], VssSearchRow>(
          `
          SELECT rowid, distance
          FROM vss_chunks
          WHERE vss_search(embedding, vss_search_params(json(?), ?))
          LIMIT ?
          `
        )
        .all(vectorJson, topK, topK);

      const results: SearchResult[] = [];
      for (const row of rows) {
        const id = this.idByRowId.get(row.rowid);
        if (!id) {
          continue;
        }
        results.push({ id, distance: row.distance });
      }

      if (results.length > 0) {
        return results;
      }
    } catch {
      this.vssEnabled = false;
    }

    return [];
  }

  private upsertVssVector(rowId: number, embedding: number[]): void {
    if (!this.vssEnabled) {
      return;
    }

    const vectorJson = JSON.stringify(embedding);
    try {
      this.db.prepare(`DELETE FROM vss_chunks WHERE rowid = ?`).run(rowId);
      this.db.prepare(`INSERT INTO vss_chunks(rowid, embedding) VALUES (?, json(?))`).run(
        rowId,
        vectorJson
      );
    } catch {
      this.vssEnabled = false;
    }
  }

  private removeVssVector(rowId: number): void {
    if (!this.vssEnabled) {
      return;
    }

    try {
      this.db.prepare(`DELETE FROM vss_chunks WHERE rowid = ?`).run(rowId);
    } catch {
      this.vssEnabled = false;
    }
  }
  /* c8 ignore stop */

  private searchFallback(queryEmbedding: number[], topK: number): SearchResult[] {
    const scored: SearchResult[] = [];

    for (const [id, embedding] of this.embeddings.entries()) {
      scored.push({
        id,
        distance: cosineDistance(queryEmbedding, embedding)
      });
    }

    scored.sort((left, right) => {
      if (left.distance === right.distance) {
        return left.id.localeCompare(right.id);
      }
      return left.distance - right.distance;
    });

    return scored.slice(0, topK);
  }

  private assertDimensions(embedding: readonly number[]): void {
    if (embedding.length !== this.config.dimensions) {
      throw new Error(
        `Embedding dimension mismatch: expected ${this.config.dimensions}, received ${embedding.length}`
      );
    }

    for (const value of embedding) {
      if (!Number.isFinite(value)) {
        throw new Error('Embedding contains non-finite value');
      }
    }
  }
}
