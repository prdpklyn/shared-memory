import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { LocalDeterministicLLMClient } from '../../../src/mcp/local-llm-client.js';
import { MemoryRuntime } from '../../../src/mcp/runtime.js';
import { simulatePackContext } from '../../../src/dashboard/simulate-handler.js';

const tempDirs: string[] = [];
const runtimes: MemoryRuntime[] = [];

afterEach(() => {
  while (runtimes.length > 0) {
    const runtime = runtimes.pop();
    runtime?.close();
  }

  while (tempDirs.length > 0) {
    const directory = tempDirs.pop();
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

function createRuntime(): MemoryRuntime {
  const root = mkdtempSync(join(tmpdir(), 'simulate-handler-'));
  tempDirs.push(root);
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(
    join(root, 'CLAUDE.md'),
    [
      '# Repo Rules',
      'Keep auth changes typed and tested.',
      '',
      '## Debugging',
      'Prefer session-aware retrieval.'
    ].join('\n')
  );
  writeFileSync(
    join(root, 'src', 'auth.ts'),
    [
      "import { SessionStore } from './session';",
      '',
      'export function authMiddleware() {',
      '  return SessionStore;',
      '}'
    ].join('\n')
  );
  writeFileSync(join(root, 'src', 'session.ts'), 'export const SessionStore = true;\n');

  const runtime = new MemoryRuntime({
    dbPath: ':memory:',
    llmClient: new LocalDeterministicLLMClient({ embeddingDimensions: 1536 }),
    projectRoot: root,
    projectId: 'dashboard-fixture'
  });
  runtimes.push(runtime);

  return runtime;
}

describe('simulate handler', () => {
  it('returns packed and dropped candidates without persisting a trace', async () => {
    const runtime = createRuntime();
    await runtime.ingestProfile({
      fields: {
        owner: 'community',
        focus: 'auth flow'
      }
    });
    await runtime.ingestKnowledge({
      content: [
        '# Auth',
        'The auth middleware delegates to SessionStore.',
        '',
        '## Tests',
        'Run auth regression tests before release.'
      ].join('\n'),
      source: 'docs/auth.md',
      scope: {
        level: 'project',
        projectId: 'dashboard-fixture'
      }
    });
    await runtime.ingestKnowledge({
      content: [
        '# Dashboard',
        'The Try It tab should show selected and dropped context items.',
        '',
        '## Guidance',
        'Prefer readable reasons over raw candidate ids.',
        'Keep the output small enough to compare budgets quickly.'
      ].join('\n'),
      source: 'docs/dashboard.md',
      scope: {
        level: 'project',
        projectId: 'dashboard-fixture'
      }
    });
    await runtime.ingestProject({
      projectName: 'dashboard-fixture',
      update: {
        owner: 'community',
        releaseFocus: 'simulate selected and dropped candidates',
        notes: 'The Try It tab should favor a concise packed preview over internals.'
      },
      scope: {
        level: 'project',
        projectId: 'dashboard-fixture'
      }
    });

    runtime.logAction({
      actionType: 'read',
      files: ['src/auth.ts'],
      topic: 'auth flow',
      importance: 0.9,
      scope: {
        level: 'session',
        projectId: 'dashboard-fixture',
        sessionId: 'session-tryit'
      }
    });

    const traceCountBefore = runtime.getStats().traceCount;
    const result = await simulatePackContext(runtime, {
      query: 'auth middleware session store',
      taskType: 'follow_up',
      tokenBudget: 80
    });
    const traceCountAfter = runtime.getStats().traceCount;

    expect(result.ok).toBe(true);
    expect(result.request.taskType).toBe('follow_up');
    expect(result.selected.length).toBeGreaterThan(0);
    expect(Array.isArray(result.dropped)).toBe(true);
    expect(result.summary.selectedCount).toBe(result.selected.length);
    expect(result.summary.droppedCount).toBe(result.dropped.length);
    expect(result.summary.contextText).toContain('1.');
    expect(traceCountAfter).toBe(traceCountBefore);
  });

  it('uses the query payload to change the simulation budget and output', async () => {
    const runtime = createRuntime();
    await runtime.ingestKnowledge({
      content: '# Session Notes\nPrefer concise context packs.',
      source: 'docs/notes.md',
      scope: {
        level: 'project',
        projectId: 'dashboard-fixture'
      }
    });

    const small = await simulatePackContext(runtime, {
      query: 'prefer concise context',
      taskType: 'general',
      tokenBudget: 40
    });
    const large = await simulatePackContext(runtime, {
      query: 'prefer concise context',
      taskType: 'general',
      tokenBudget: 400
    });

    expect(large.summary.totalTokens).toBeGreaterThanOrEqual(small.summary.totalTokens);
    expect(large.summary.selectedCount).toBeGreaterThanOrEqual(small.summary.selectedCount);
  });

  it('coerces malformed selected and dropped payloads into safe dashboard output', async () => {
    const runtime = {
      getStats: () => ({ traceCount: 4 }),
      async simulatePackContext() {
        return {
          traceId: 'trace-malformed',
          items: [
            {
              candidate: {
                id: 'candidate-1',
                sourceType: 'memory',
                tokenCount: 7,
                scope: null,
                provenance: null,
                signals: null
              },
              score: 0.42,
              utilityPerToken: 0.06
            }
          ],
          metadata: {
            totalTokens: 7
          },
          footer: 'footer',
          contextText: '1. candidate-1'
        };
      },
      async inspect() {
        return {
          data: {
            droppedItems: [
              null,
              {
                candidateId: 'candidate-2',
                sourceType: 'graph',
                reason: 'source_cap',
                detail: 'Dropped by cap.',
                tokenCount: 10,
                score: 0.1,
                utilityPerToken: 0.01,
                remainingBudget: 9,
                sourceCap: 2,
                overlapPenalty: 0.3,
                marginalGain: 0.25
              }
            ],
            droppedByReason: null
          }
        };
      }
    };

    const result = await simulatePackContext(runtime as never, {
      query: 'malformed dashboard payload',
      taskType: 'general',
      tokenBudget: 50
    });

    expect(result.selected[0]?.scope.level).toBe('global');
    expect(result.selected[0]?.provenance).toEqual({});
    expect(result.selected[0]?.signals).toEqual({});
    expect(result.dropped[0]?.candidateId).toBe('');
    expect(result.dropped[0]?.reason).toBe('unknown');
    expect(result.dropped[1]?.sourceCap).toBe(2);
    expect(result.dropped[1]?.overlapPenalty).toBe(0.3);
    expect(result.dropped[1]?.marginalGain).toBe(0.25);
    expect(result.droppedByReason).toEqual({});
  });

  it('throws if a simulation mutates the durable trace count', async () => {
    let traceCount = 3;
    const runtime = {
      getStats: () => ({ traceCount }),
      async simulatePackContext() {
        traceCount = 4;
        return {
          traceId: 'trace-mutated',
          items: [],
          metadata: {
            totalTokens: 0
          },
          footer: '',
          contextText: ''
        };
      },
      async inspect() {
        return {
          data: {}
        };
      }
    };

    await expect(
      simulatePackContext(runtime as never, {
        query: 'trace mutation guard',
        taskType: 'general',
        tokenBudget: 40
      })
    ).rejects.toThrow(/should not persist retrieval traces/);
  });
});
