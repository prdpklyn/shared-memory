function cosineDistance(left, right) {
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
    db;
    config;
    embeddings = new Map();
    rowIdById = new Map();
    idByRowId = new Map();
    nextRowId = 1;
    insertsSinceRebuild = 0;
    vssEnabled;
    constructor(db, config) {
        this.db = db;
        this.config = config;
        this.vssEnabled = this.detectVssAvailability();
    }
    upsert(id, embedding) {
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
    search(queryEmbedding, topK) {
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
    remove(id) {
        const rowId = this.rowIdById.get(id);
        if (rowId !== undefined) {
            this.removeVssVector(rowId);
            this.rowIdById.delete(id);
            this.idByRowId.delete(rowId);
        }
        this.embeddings.delete(id);
    }
    rebuild() {
        if (this.vssEnabled) {
            try {
                this.db.prepare(`DELETE FROM vss_chunks`).run();
                for (const [id, embedding] of this.embeddings.entries()) {
                    const rowId = this.rowIdById.get(id);
                    if (rowId === undefined) {
                        continue;
                    }
                    const vectorJson = JSON.stringify(embedding);
                    this.db.prepare(`INSERT INTO vss_chunks(rowid, embedding) VALUES (?, json(?))`).run(rowId, vectorJson);
                }
            }
            catch {
                this.vssEnabled = false;
            }
        }
        this.insertsSinceRebuild = 0;
    }
    count() {
        return this.embeddings.size;
    }
    needsRebuild() {
        return this.insertsSinceRebuild > this.config.rebuildAfterBatchSize;
    }
    /* c8 ignore start */
    detectVssAvailability() {
        try {
            const row = this.db
                .prepare(`
          SELECT name
          FROM sqlite_master
          WHERE type = ?
            AND name = ?
          `)
                .get('table', 'vss_chunks');
            if (!row) {
                return false;
            }
            this.db.prepare(`SELECT rowid FROM vss_chunks LIMIT 0`).all();
            return true;
        }
        catch {
            return false;
        }
    }
    searchVss(queryEmbedding, topK) {
        if (!this.vssEnabled) {
            return [];
        }
        try {
            const vectorJson = JSON.stringify(queryEmbedding);
            const rows = this.db
                .prepare(`
          SELECT rowid, distance
          FROM vss_chunks
          WHERE vss_search(embedding, vss_search_params(json(?), ?))
          LIMIT ?
          `)
                .all(vectorJson, topK, topK);
            const results = [];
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
        }
        catch {
            this.vssEnabled = false;
        }
        return [];
    }
    upsertVssVector(rowId, embedding) {
        if (!this.vssEnabled) {
            return;
        }
        const vectorJson = JSON.stringify(embedding);
        try {
            this.db.prepare(`DELETE FROM vss_chunks WHERE rowid = ?`).run(rowId);
            this.db.prepare(`INSERT INTO vss_chunks(rowid, embedding) VALUES (?, json(?))`).run(rowId, vectorJson);
        }
        catch {
            this.vssEnabled = false;
        }
    }
    removeVssVector(rowId) {
        if (!this.vssEnabled) {
            return;
        }
        try {
            this.db.prepare(`DELETE FROM vss_chunks WHERE rowid = ?`).run(rowId);
        }
        catch {
            this.vssEnabled = false;
        }
    }
    /* c8 ignore stop */
    searchFallback(queryEmbedding, topK) {
        const scored = [];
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
    assertDimensions(embedding) {
        if (embedding.length !== this.config.dimensions) {
            throw new Error(`Embedding dimension mismatch: expected ${this.config.dimensions}, received ${embedding.length}`);
        }
        for (const value of embedding) {
            if (!Number.isFinite(value)) {
                throw new Error('Embedding contains non-finite value');
            }
        }
    }
}
//# sourceMappingURL=vector-index.js.map