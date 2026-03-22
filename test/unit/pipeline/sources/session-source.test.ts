import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { createTokenCounter } from '../../../../src/core/token-counter.js';
import { SessionLog } from '../../../../src/pipeline/session-log.js';
import { SessionSource } from '../../../../src/pipeline/sources/session-source.js';
import { runMigrations } from '../../../../src/storage/migrator.js';

describe('SessionSource', () => {
  const databases: Database.Database[] = [];

  afterEach(() => {
    for (const db of databases) {
      db.close();
    }
    databases.length = 0;
  });

  it('returns empty without session scope', async () => {
    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const source = new SessionSource({
      sessionLog: new SessionLog(db),
      tokenCounter: createTokenCounter({
        model: 'unit-test',
        charsPerToken: 1,
        safetyMargin: 0
      })
    });

    const candidates = await source.generate({
      query: 'auth',
      queryEmbedding: [1, 0],
      scope: { level: 'project', projectId: 'repo-a' },
      tokenBudget: 200,
      taskType: 'general'
    });

    expect(candidates).toEqual([]);
  });

  it('maps session actions into recency-weighted candidates', async () => {
    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const sessionLog = new SessionLog(db);
    sessionLog.append({
      scope: {
        level: 'session',
        projectId: 'repo-a',
        sessionId: 'session-1'
      },
      actionType: 'read',
      files: ['src/auth.ts'],
      topic: 'auth'
    });
    sessionLog.append({
      scope: {
        level: 'session',
        projectId: 'repo-a',
        sessionId: 'session-1'
      },
      actionType: 'decision',
      topic: 'scope',
      importance: 0.9,
      outcome: 'Use exact writes'
    });

    const source = new SessionSource({
      sessionLog,
      tokenCounter: createTokenCounter({
        model: 'unit-test',
        charsPerToken: 1,
        safetyMargin: 0
      }),
      nowProvider: () => new Date('2026-03-22T00:00:00.000Z')
    });

    const candidates = await source.generate({
      query: 'scope decision',
      queryEmbedding: [1, 0],
      scope: { level: 'session', projectId: 'repo-a', sessionId: 'session-1' },
      tokenBudget: 200,
      taskType: 'general'
    });

    expect(candidates).toHaveLength(2);
    expect(candidates[0]?.signals.sessionRecency).toBeGreaterThan(0);
    expect(candidates[0]?.scope.sessionId).toBe('session-1');
    expect(candidates.find((candidate) => candidate.content.includes('decision'))?.signals.decisionValue).toBeGreaterThan(0.8);
  });
});
