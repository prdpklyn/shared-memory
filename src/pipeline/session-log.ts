import type Database from 'better-sqlite3';
import { v4 as uuidv4 } from 'uuid';

import {
  matchesMemoryScope,
  normalizeMemoryScope,
  type MemoryScope,
  type MemoryScopeQuery
} from '../core/types.js';

export const SESSION_ACTION_TYPES = ['read', 'edit', 'query', 'decision'] as const;
export type SessionActionType = (typeof SESSION_ACTION_TYPES)[number];

export type SessionAction = {
  id: string;
  scope: MemoryScope;
  actionType: SessionActionType;
  files: string[];
  topic?: string;
  importance: number;
  outcome?: string;
  createdAt: string;
};

export type SessionActionRecord = SessionAction;

export type SessionActionInput = {
  scope?: MemoryScope;
  sessionId?: string;
  projectId?: string;
  actionType: SessionActionType;
  files?: string[];
  topic?: string;
  importance?: number;
  outcome?: string;
};

type SessionActionRow = {
  id: string;
  project_id: string | null;
  session_id: string;
  action_type: SessionActionType;
  files: string;
  topic: string | null;
  importance: number;
  outcome: string | null;
  created_at: string;
};

type CountRow = {
  count: number;
};

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function clampImportance(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return 0.5;
  }

  return Math.max(0, Math.min(1, value));
}

function normalizeOptionalString(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized && normalized.length > 0 ? normalized : undefined;
}

function mapRow(row: SessionActionRow): SessionAction {
  return {
    id: row.id,
    scope: normalizeMemoryScope({
      level: 'session',
      projectId: row.project_id ?? undefined,
      sessionId: row.session_id
    }),
    actionType: row.action_type,
    files: parseJson<string[]>(row.files, []),
    topic: row.topic ?? undefined,
    importance: clampImportance(row.importance),
    outcome: row.outcome ?? undefined,
    createdAt: row.created_at
  };
}

export class SessionLog {
  private readonly db: Database.Database;

  public constructor(db: Database.Database) {
    this.db = db;
  }

  public append(input: SessionActionInput): SessionAction {
    const now = new Date().toISOString();
    const scope = normalizeMemoryScope(input.scope ?? {
      level: 'session',
      projectId: input.projectId,
      sessionId: input.sessionId
    });
    const action: SessionAction = {
      id: uuidv4(),
      scope,
      actionType: input.actionType,
      files: [...(input.files ?? [])]
        .map((file) => file.trim())
        .filter((file) => file.length > 0),
      topic: normalizeOptionalString(input.topic),
      importance: clampImportance(input.importance),
      outcome: normalizeOptionalString(input.outcome),
      createdAt: now
    };

    this.db.prepare(
      `
      INSERT INTO session_actions (
        id,
        session_id,
        project_id,
        action_type,
        files,
        topic,
        importance,
        outcome,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
    ).run(
      action.id,
      action.scope.sessionId ?? '',
      action.scope.projectId ?? null,
      action.actionType,
      JSON.stringify(action.files),
      action.topic ?? null,
      action.importance,
      action.outcome ?? null,
      action.createdAt
    );

    return action;
  }

  public list(query?: MemoryScopeQuery & { limit?: number }): SessionAction[] {
    const rows = this.db.prepare<[], SessionActionRow>(
      `
      SELECT *
      FROM session_actions
      ORDER BY created_at DESC
      `
    ).all();

    const actions = rows
      .map((row) => mapRow(row))
      .filter((action) => matchesMemoryScope(action.scope, query));

    if (query?.limit === undefined || query.limit <= 0) {
      return actions;
    }

    return actions.slice(0, query.limit);
  }

  public count(): number {
    const row = this.db.prepare<[], CountRow>(
      `SELECT COUNT(*) as count FROM session_actions`
    ).get();

    return row?.count ?? 0;
  }

  public countSince(sessionId: string, timestamp: string): number {
    const row = this.db.prepare<[string, string], CountRow>(
      `
      SELECT COUNT(*) as count
      FROM session_actions
      WHERE session_id = ?
        AND created_at >= ?
      `
    ).get(sessionId, timestamp);

    return row?.count ?? 0;
  }

  public listForSession(sessionId: string, limit?: number): SessionAction[] {
    return this.list({
      scope: {
        level: 'session',
        sessionId
      },
      visibility: 'exact',
      limit
    });
  }
}
