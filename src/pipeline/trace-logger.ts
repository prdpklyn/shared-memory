import Database from 'better-sqlite3';
import { v4 as uuidv4 } from 'uuid';

import { runMigrations } from '../storage/migrator.js';
import type {
  TaskType,
  TraceEntry,
  TraceFeedback,
  TraceFeedbackRecord,
  TraceLogger,
  TraceOutcome,
  TracePackedItem,
  TraceFeedbackSource
} from './types.js';

type TraceRow = {
  trace_id: string;
  session_id: string;
  project_id: string | null;
  query: string;
  task_type: TaskType;
  packed_items: string;
  packed_files: string;
  total_tokens: number;
  retrieval_latency_ms: number | null;
  created_at: string;
  feedback_id: string | null;
  feedback_outcome: TraceOutcome | null;
  feedback_missed_files: string | null;
  feedback_turns_to_complete: number | null;
  feedback_quality_signal: number | null;
  feedback_source: TraceFeedbackSource | null;
  feedback_created_at: string | null;
};

type CountRow = {
  count: number;
};

export type TraceFeedbackExample = {
  trace: TraceEntry;
  feedback: TraceFeedbackRecord;
};

function parseJson<T>(value: string | null, fallback: T): T {
  if (value === null) {
    return fallback;
  }

  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function normalizeFiles(files: string[] | undefined): string[] {
  return [...new Set((files ?? [])
    .map((file) => file.trim())
    .filter((file) => file.length > 0))]
    .sort((left, right) => left.localeCompare(right));
}

function normalizeTurnsToComplete(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) {
    return undefined;
  }

  const normalized = Math.max(0, Math.floor(value));
  return normalized;
}

function normalizeQualitySignal(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) {
    return undefined;
  }

  return Math.max(0, Math.min(1, value));
}

function mapRow(row: TraceRow): TraceEntry {
  const feedback: TraceFeedbackRecord | null = row.feedback_id === null
    ? null
    : {
        id: row.feedback_id,
        traceId: row.trace_id,
        outcome: row.feedback_outcome ?? 'partial',
        missedFiles: normalizeFiles(parseJson<string[]>(row.feedback_missed_files, [])),
        turnsToComplete: row.feedback_turns_to_complete ?? undefined,
        qualitySignal: row.feedback_quality_signal ?? undefined,
        source: row.feedback_source ?? 'explicit',
        createdAt: row.feedback_created_at ?? row.created_at
      };

  return {
    traceId: row.trace_id,
    sessionId: row.session_id,
    projectId: row.project_id ?? undefined,
    timestamp: row.created_at,
    query: row.query,
    taskType: row.task_type,
    packedItems: parseJson<TracePackedItem[]>(row.packed_items, []),
    packedFiles: normalizeFiles(parseJson<string[]>(row.packed_files, [])),
    totalTokens: row.total_tokens,
    retrievalLatencyMs: row.retrieval_latency_ms ?? 0,
    feedback
  };
}

export class SqliteTraceLogger implements TraceLogger {
  private readonly db: Database.Database;

  public constructor(db: Database.Database) {
    this.db = db;
  }

  public logRetrieval(entry: TraceEntry): void {
    this.db.prepare(
      `
      INSERT INTO retrieval_traces (
        id,
        session_id,
        project_id,
        query,
        task_type,
        packed_items,
        packed_files,
        total_tokens,
        retrieval_latency_ms,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        session_id = excluded.session_id,
        project_id = excluded.project_id,
        query = excluded.query,
        task_type = excluded.task_type,
        packed_items = excluded.packed_items,
        packed_files = excluded.packed_files,
        total_tokens = excluded.total_tokens,
        retrieval_latency_ms = excluded.retrieval_latency_ms,
        created_at = excluded.created_at
      `
    ).run(
      entry.traceId,
      entry.sessionId,
      entry.projectId ?? null,
      entry.query,
      entry.taskType,
      JSON.stringify(entry.packedItems),
      JSON.stringify(normalizeFiles(entry.packedFiles)),
      Math.max(0, Math.floor(entry.totalTokens)),
      Math.max(0, Math.floor(entry.retrievalLatencyMs)),
      entry.timestamp
    );
  }

  public logFeedback(feedback: TraceFeedback): TraceFeedbackRecord {
    const trace = this.getById(feedback.traceId);
    if (trace === null) {
      throw new Error(`Unknown traceId: ${feedback.traceId}`);
    }

    const record: TraceFeedbackRecord = {
      id: uuidv4(),
      traceId: feedback.traceId,
      outcome: feedback.outcome,
      missedFiles: normalizeFiles(feedback.missedFiles),
      turnsToComplete: normalizeTurnsToComplete(feedback.turnsToComplete),
      qualitySignal: normalizeQualitySignal(feedback.qualitySignal),
      source: feedback.source ?? 'explicit',
      createdAt: new Date().toISOString()
    };

    this.db.prepare(
      `
      INSERT INTO trace_feedback (
        id,
        trace_id,
        outcome,
        missed_files,
        turns_to_complete,
        quality_signal,
        source,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(trace_id) DO UPDATE SET
        id = excluded.id,
        outcome = excluded.outcome,
        missed_files = excluded.missed_files,
        turns_to_complete = excluded.turns_to_complete,
        quality_signal = excluded.quality_signal,
        source = excluded.source,
        created_at = excluded.created_at
      `
    ).run(
      record.id,
      record.traceId,
      record.outcome,
      JSON.stringify(record.missedFiles ?? []),
      record.turnsToComplete ?? null,
      record.qualitySignal ?? null,
      record.source,
      record.createdAt
    );

    return record;
  }

  public getRecent(limit = 10): TraceEntry[] {
    return this.listByQuery(
      `
      SELECT
        t.id as trace_id,
        t.session_id,
        t.project_id,
        t.query,
        t.task_type,
        t.packed_items,
        t.packed_files,
        t.total_tokens,
        t.retrieval_latency_ms,
        t.created_at,
        f.id as feedback_id,
        f.outcome as feedback_outcome,
        f.missed_files as feedback_missed_files,
        f.turns_to_complete as feedback_turns_to_complete,
        f.quality_signal as feedback_quality_signal,
        f.source as feedback_source,
        f.created_at as feedback_created_at
      FROM retrieval_traces t
      LEFT JOIN trace_feedback f ON f.trace_id = t.id
      ORDER BY t.created_at DESC
      LIMIT ?
      `,
      [Math.max(1, Math.floor(limit))]
    );
  }

  public getLast(): TraceEntry | null {
    return this.getRecent(1)[0] ?? null;
  }

  public getById(traceId: string): TraceEntry | null {
    return this.listByQuery(
      `
      SELECT
        t.id as trace_id,
        t.session_id,
        t.project_id,
        t.query,
        t.task_type,
        t.packed_items,
        t.packed_files,
        t.total_tokens,
        t.retrieval_latency_ms,
        t.created_at,
        f.id as feedback_id,
        f.outcome as feedback_outcome,
        f.missed_files as feedback_missed_files,
        f.turns_to_complete as feedback_turns_to_complete,
        f.quality_signal as feedback_quality_signal,
        f.source as feedback_source,
        f.created_at as feedback_created_at
      FROM retrieval_traces t
      LEFT JOIN trace_feedback f ON f.trace_id = t.id
      WHERE t.id = ?
      LIMIT 1
      `,
      [traceId]
    )[0] ?? null;
  }

  public getLastForSession(sessionId: string): TraceEntry | null {
    return this.listByQuery(
      `
      SELECT
        t.id as trace_id,
        t.session_id,
        t.project_id,
        t.query,
        t.task_type,
        t.packed_items,
        t.packed_files,
        t.total_tokens,
        t.retrieval_latency_ms,
        t.created_at,
        f.id as feedback_id,
        f.outcome as feedback_outcome,
        f.missed_files as feedback_missed_files,
        f.turns_to_complete as feedback_turns_to_complete,
        f.quality_signal as feedback_quality_signal,
        f.source as feedback_source,
        f.created_at as feedback_created_at
      FROM retrieval_traces t
      LEFT JOIN trace_feedback f ON f.trace_id = t.id
      WHERE t.session_id = ?
      ORDER BY t.created_at DESC
      LIMIT 1
      `,
      [sessionId]
    )[0] ?? null;
  }

  public countTraces(): number {
    const row = this.db.prepare<[], CountRow>(
      `SELECT COUNT(*) as count FROM retrieval_traces`
    ).get();
    return row?.count ?? 0;
  }

  public countFeedback(): number {
    const row = this.db.prepare<[], CountRow>(
      `SELECT COUNT(*) as count FROM trace_feedback`
    ).get();
    return row?.count ?? 0;
  }

  public listFeedbackExamples(taskType?: TaskType, limit = 200): TraceFeedbackExample[] {
    const rows = taskType === undefined
      ? this.db.prepare<[number], TraceRow>(
          `
          SELECT
            t.id as trace_id,
            t.session_id,
            t.project_id,
            t.query,
            t.task_type,
            t.packed_items,
            t.packed_files,
            t.total_tokens,
            t.retrieval_latency_ms,
            t.created_at,
            f.id as feedback_id,
            f.outcome as feedback_outcome,
            f.missed_files as feedback_missed_files,
            f.turns_to_complete as feedback_turns_to_complete,
            f.quality_signal as feedback_quality_signal,
            f.source as feedback_source,
            f.created_at as feedback_created_at
          FROM retrieval_traces t
          INNER JOIN trace_feedback f ON f.trace_id = t.id
          ORDER BY t.created_at DESC
          LIMIT ?
          `
        ).all(Math.max(1, Math.floor(limit)))
      : this.db.prepare<[TaskType, number], TraceRow>(
          `
          SELECT
            t.id as trace_id,
            t.session_id,
            t.project_id,
            t.query,
            t.task_type,
            t.packed_items,
            t.packed_files,
            t.total_tokens,
            t.retrieval_latency_ms,
            t.created_at,
            f.id as feedback_id,
            f.outcome as feedback_outcome,
            f.missed_files as feedback_missed_files,
            f.turns_to_complete as feedback_turns_to_complete,
            f.quality_signal as feedback_quality_signal,
            f.source as feedback_source,
            f.created_at as feedback_created_at
          FROM retrieval_traces t
          INNER JOIN trace_feedback f ON f.trace_id = t.id
          WHERE t.task_type = ?
          ORDER BY t.created_at DESC
          LIMIT ?
          `
        ).all(taskType, Math.max(1, Math.floor(limit)));

    return rows
      .map((row) => mapRow(row))
      .reduce<TraceFeedbackExample[]>((examples, trace) => {
        const feedback = trace.feedback;
        if (feedback !== null && feedback !== undefined) {
          examples.push({
            trace,
            feedback
          });
        }

        return examples;
      }, []);
  }

  private listByQuery(sql: string, params: unknown[]): TraceEntry[] {
    return this.db.prepare(sql).all(...params).map((row) => mapRow(row as TraceRow));
  }
}

export class InMemoryTraceLogger extends SqliteTraceLogger {
  private readonly ownedDb: Database.Database;

  public constructor() {
    const db = new Database(':memory:');
    runMigrations(db);
    super(db);
    this.ownedDb = db;
  }

  public close(): void {
    this.ownedDb.close();
  }
}

export const __internal = Object.freeze({
  parseJson,
  normalizeFiles,
  normalizeTurnsToComplete,
  normalizeQualitySignal
});
