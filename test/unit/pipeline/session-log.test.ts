import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { SessionLog } from '../../../src/pipeline/session-log.js';
import { runMigrations } from '../../../src/storage/migrator.js';

describe('SessionLog', () => {
  const databases: Database.Database[] = [];

  afterEach(() => {
    for (const db of databases) {
      db.close();
    }
    databases.length = 0;
  });

  it('appends, lists, and counts session actions', () => {
    const db = new Database(':memory:');
    databases.push(db);
    runMigrations(db);

    const sessionLog = new SessionLog(db);
    const first = sessionLog.append({
      scope: {
        level: 'session',
        projectId: 'repo-a',
        sessionId: 'session-1'
      },
      actionType: 'read',
      files: ['src/a.ts'],
      topic: 'auth'
    });
    const second = sessionLog.append({
      scope: {
        level: 'session',
        projectId: 'repo-a',
        sessionId: 'session-1'
      },
      actionType: 'decision',
      importance: 0.9,
      outcome: 'Use explicit scopes'
    });

    const listed = sessionLog.list({
      scope: {
        level: 'session',
        sessionId: 'session-1'
      },
      visibility: 'exact'
    });

    expect(first.id).toBeTruthy();
    expect(second.id).toBeTruthy();
    expect(listed).toHaveLength(2);
    expect(new Set(listed.map((action) => action.actionType))).toEqual(new Set(['read', 'decision']));
    expect(sessionLog.count()).toBe(2);
  });
});
