import type Database from 'better-sqlite3';

import { lexicalOverlapScore } from '../pipeline/text-similarity.js';

export interface GraphNodeRecord {
  id: string;
  nodeType: 'file';
  name: string;
  filePath: string;
  language: string;
  symbols: string[];
  contentHash: string;
  searchText: string;
  graphRank: number;
  createdAt: string;
  updatedAt: string;
}

export interface GraphEdgeRecord {
  id: string;
  sourceId: string;
  targetId: string;
  edgeType: 'imports';
  weight: number;
  createdAt: string;
}

export interface GraphFileMatch extends GraphNodeRecord {
  queryScore: number;
}

type GraphNodeRow = {
  id: string;
  node_type: 'file';
  name: string;
  file_path: string;
  language: string;
  symbols_json: string;
  content_hash: string;
  search_text: string;
  graph_rank: number;
  created_at: string;
  updated_at: string;
};

type GraphEdgeRow = {
  source_id: string;
  target_id: string;
};

function fromNodeRow(row: GraphNodeRow): GraphNodeRecord {
  let symbols: string[] = [];
  try {
    const parsed = JSON.parse(row.symbols_json) as unknown;
    if (Array.isArray(parsed)) {
      symbols = parsed.filter((value): value is string => typeof value === 'string');
    }
  } catch {
    symbols = [];
  }

  return {
    id: row.id,
    nodeType: row.node_type,
    name: row.name,
    filePath: row.file_path,
    language: row.language,
    symbols,
    contentHash: row.content_hash,
    searchText: row.search_text,
    graphRank: row.graph_rank,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export class GraphStore {
  private readonly db: Database.Database;

  public constructor(db: Database.Database) {
    this.db = db;
  }

  public replaceFileGraph(nodes: readonly GraphNodeRecord[], edges: readonly GraphEdgeRecord[]): void {
    const insertNode = this.db.prepare(`
      INSERT INTO graph_nodes (
        id,
        node_type,
        name,
        file_path,
        language,
        symbols_json,
        content_hash,
        search_text,
        graph_rank,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertEdge = this.db.prepare(`
      INSERT INTO graph_edges (
        id,
        source_id,
        target_id,
        edge_type,
        weight,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?)
    `);

    const replace = this.db.transaction((nextNodes: readonly GraphNodeRecord[], nextEdges: readonly GraphEdgeRecord[]) => {
      this.db.prepare(`DELETE FROM graph_edges`).run();
      this.db.prepare(`DELETE FROM graph_nodes`).run();

      for (const node of nextNodes) {
        insertNode.run(
          node.id,
          node.nodeType,
          node.name,
          node.filePath,
          node.language,
          JSON.stringify(node.symbols),
          node.contentHash,
          node.searchText,
          node.graphRank,
          node.createdAt,
          node.updatedAt
        );
      }

      for (const edge of nextEdges) {
        insertEdge.run(
          edge.id,
          edge.sourceId,
          edge.targetId,
          edge.edgeType,
          edge.weight,
          edge.createdAt
        );
      }
    });

    replace(nodes, edges);
  }

  public listFileNodes(): GraphNodeRecord[] {
    const rows = this.db.prepare<[], GraphNodeRow>(`
      SELECT
        id,
        node_type,
        name,
        file_path,
        language,
        symbols_json,
        content_hash,
        search_text,
        graph_rank,
        created_at,
        updated_at
      FROM graph_nodes
      WHERE node_type = 'file'
      ORDER BY file_path ASC
    `).all();

    return rows.map(fromNodeRow);
  }

  public getFileNodeByPath(filePath: string): GraphNodeRecord | null {
    const row = this.db.prepare<[string], GraphNodeRow>(`
      SELECT
        id,
        node_type,
        name,
        file_path,
        language,
        symbols_json,
        content_hash,
        search_text,
        graph_rank,
        created_at,
        updated_at
      FROM graph_nodes
      WHERE node_type = 'file'
        AND file_path = ?
    `).get(filePath);

    return row ? fromNodeRow(row) : null;
  }

  public searchFiles(query: string, limit: number): GraphFileMatch[] {
    const boundedLimit = Math.max(1, Math.floor(limit));
    const matches = this.listFileNodes()
      .map((node) => {
        const queryScore = Math.max(
          lexicalOverlapScore(query, node.searchText),
          lexicalOverlapScore(query, node.filePath)
        );

        return {
          ...node,
          queryScore
        };
      })
      .filter((node) => node.queryScore > 0)
      .sort((left, right) => {
        if (left.queryScore === right.queryScore) {
          if (left.graphRank === right.graphRank) {
            return left.filePath.localeCompare(right.filePath);
          }
          return right.graphRank - left.graphRank;
        }
        return right.queryScore - left.queryScore;
      });

    return matches.slice(0, boundedLimit);
  }

  public expandNeighbors(filePaths: readonly string[], depth: number, limit: number): GraphNodeRecord[] {
    if (filePaths.length === 0 || depth <= 0 || limit <= 0) {
      return [];
    }

    const nodes = this.listFileNodes();
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const sourceIds = filePaths
      .map((filePath) => this.getFileNodeByPath(filePath)?.id)
      .filter((id): id is string => id !== undefined);

    if (sourceIds.length === 0) {
      return [];
    }

    const edges = this.db.prepare<[], GraphEdgeRow>(`
      SELECT source_id, target_id
      FROM graph_edges
    `).all();

    const adjacency = new Map<string, Set<string>>();
    for (const edge of edges) {
      const outgoing = adjacency.get(edge.source_id) ?? new Set<string>();
      outgoing.add(edge.target_id);
      adjacency.set(edge.source_id, outgoing);

      const incoming = adjacency.get(edge.target_id) ?? new Set<string>();
      incoming.add(edge.source_id);
      adjacency.set(edge.target_id, incoming);
    }

    const visited = new Set(sourceIds);
    let frontier = new Set(sourceIds);
    const collected: GraphNodeRecord[] = [];

    for (let level = 0; level < depth; level += 1) {
      const nextFrontier = new Set<string>();

      for (const nodeId of frontier) {
        const neighbors = adjacency.get(nodeId) ?? new Set<string>();
        for (const neighborId of neighbors) {
          if (visited.has(neighborId)) {
            continue;
          }

          visited.add(neighborId);
          nextFrontier.add(neighborId);
          const node = nodeById.get(neighborId);
          if (node) {
            collected.push(node);
          }
        }
      }

      frontier = nextFrontier;
      if (frontier.size === 0) {
        break;
      }
    }

    collected.sort((left, right) => {
      if (left.graphRank === right.graphRank) {
        return left.filePath.localeCompare(right.filePath);
      }
      return right.graphRank - left.graphRank;
    });

    return collected.slice(0, Math.max(0, limit));
  }

  public listConnectedFilePaths(filePath: string, limit = 5): string[] {
    const node = this.getFileNodeByPath(filePath);
    if (!node) {
      return [];
    }

    const rows = this.db.prepare<[string, string, number], { file_path: string }>(`
      SELECT DISTINCT other.file_path AS file_path
      FROM graph_edges edge
      JOIN graph_nodes source ON source.id = edge.source_id
      JOIN graph_nodes target ON target.id = edge.target_id
      JOIN graph_nodes other ON (
        (edge.source_id = ? AND other.id = edge.target_id)
        OR
        (edge.target_id = ? AND other.id = edge.source_id)
      )
      WHERE source.node_type = 'file'
        AND target.node_type = 'file'
      ORDER BY other.graph_rank DESC, other.file_path ASC
      LIMIT ?
    `).all(node.id, node.id, Math.max(1, limit));

    return rows.map((row) => row.file_path);
  }

  public countNodes(): number {
    const row = this.db.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM graph_nodes`).get();
    return row?.count ?? 0;
  }

  public countEdges(): number {
    const row = this.db.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM graph_edges`).get();
    return row?.count ?? 0;
  }
}
