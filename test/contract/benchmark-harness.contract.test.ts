import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { RetrievalBenchmarkHarness } from '../../src/benchmark/harness.js';
import type { BenchmarkScenario } from '../../src/benchmark/types.js';
import { LocalDeterministicLLMClient } from '../../src/mcp/local-llm-client.js';
import { MemoryRuntime } from '../../src/mcp/runtime.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const directory of tempDirs) {
    rmSync(directory, { recursive: true, force: true });
  }
  tempDirs.length = 0;
});

function createProjectRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'benchmark-harness-'));
  tempDirs.push(root);

  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(
    join(root, 'CODEX.md'),
    [
      '# Project rules',
      'Always run auth regression tests before merge.',
      'Prefer typed helpers.'
    ].join('\n')
  );
  writeFileSync(
    join(root, 'src', 'session.ts'),
    [
      'export const sessionStore = {',
      "  name: 'session-store'",
      '};'
    ].join('\n')
  );
  writeFileSync(
    join(root, 'src', 'auth.ts'),
    [
      "import { sessionStore } from './session';",
      '',
      'export function authMiddleware() {',
      '  return sessionStore;',
      '}'
    ].join('\n')
  );
  writeFileSync(
    join(root, 'src', 'router.ts'),
    [
      "import { authMiddleware } from './auth';",
      '',
      'export const router = [authMiddleware];'
    ].join('\n')
  );

  return root;
}

function createRuntimeFactory(projectRoot: string): () => MemoryRuntime {
  return () => new MemoryRuntime({
    dbPath: ':memory:',
    llmClient: new LocalDeterministicLLMClient({ embeddingDimensions: 1536 }),
    projectRoot,
    projectId: 'repo-a'
  });
}

async function seedSharedProjectContext(runtime: MemoryRuntime): Promise<void> {
  await runtime.ingestKnowledge({
    content: [
      '# Auth notes',
      'The auth middleware talks to the session store and can regress during rollout changes.'
    ].join('\n'),
    source: 'docs/notes/unrelated-auth.md',
    scope: {
      level: 'project',
      projectId: 'repo-a'
    }
  });
  await runtime.runCompressionPasses(4);
}

describe('benchmark harness contract', () => {
  it('compares the planned scenario kinds against real runtime retrieval and pipeline assembly', async () => {
    const projectRoot = createProjectRoot();
    const harness = new RetrievalBenchmarkHarness<MemoryRuntime>({
      createRuntime: createRuntimeFactory(projectRoot)
    });

    const scenarios: BenchmarkScenario<MemoryRuntime>[] = [
      {
        id: 'bug-fix',
        kind: 'bug_fix',
        name: 'Bug fix',
        query: 'fix auth middleware regression touching the session store',
        taskType: 'bug_fix',
        scope: {
          level: 'project',
          projectId: 'repo-a'
        },
        tokenBudget: 260,
        expectedFiles: ['src/auth.ts', 'src/session.ts'],
        setup: seedSharedProjectContext
      },
      {
        id: 'cross-file-debug',
        kind: 'cross_file_debug',
        name: 'Cross-file debug',
        query: 'trace the auth middleware session store flow',
        taskType: 'bug_fix',
        scope: {
          level: 'project',
          projectId: 'repo-a'
        },
        tokenBudget: 260,
        expectedFiles: ['src/auth.ts', 'src/session.ts'],
        setup: seedSharedProjectContext
      },
      {
        id: 'architecture-question',
        kind: 'architecture_question',
        name: 'Architecture question',
        query: 'how is auth wired through router and session store',
        taskType: 'architecture',
        scope: {
          level: 'project',
          projectId: 'repo-a'
        },
        tokenBudget: 320,
        expectedFiles: ['src/auth.ts', 'src/router.ts', 'src/session.ts'],
        setup: seedSharedProjectContext
      },
      {
        id: 'follow-up-task',
        kind: 'follow_up_task',
        name: 'Follow-up task',
        query: 'what did we decide about the auth rollout?',
        taskType: 'follow_up',
        scope: {
          level: 'session',
          projectId: 'repo-a',
          sessionId: 'session-1'
        },
        tokenBudget: 120,
        setup: async (runtime) => {
          await runtime.ingestKnowledge({
            content: Array.from(
              { length: 16 },
              () => 'Auth rollout notes: keep regression checks enabled and preserve typed helper boundaries during rollout.'
            ).join('\n'),
            source: 'docs/rollout/auth-rollout.md',
            scope: {
              level: 'session',
              projectId: 'repo-a',
              sessionId: 'session-1'
            }
          });
          await runtime.runCompressionPasses(4);
          runtime.logAction({
            actionType: 'decision',
            topic: 'auth rollout',
            outcome: 'Ship in phases with auth regression checks enabled.',
            importance: 0.95,
            scope: {
              level: 'session',
              projectId: 'repo-a',
              sessionId: 'session-1'
            }
          });
        }
      },
      {
        id: 'cold-start',
        kind: 'cold_start',
        name: 'Cold start',
        query: 'what rules apply to auth regression checks before merge',
        taskType: 'general',
        scope: {
          level: 'project',
          projectId: 'repo-a'
        },
        tokenBudget: 220,
        expectedFiles: ['CODEX.md']
      }
    ];

    const report = await harness.compareScenarios(scenarios);

    expect(report.summary.scenarioCount).toBe(5);
    expect(report.summary.kindsCovered).toEqual([
      'architecture_question',
      'bug_fix',
      'cold_start',
      'cross_file_debug',
      'follow_up_task'
    ]);
    expect(report.summary.automatedMetrics).toContain('tokens_sent');
    expect(report.summary.manualMetricsPending).toEqual([
      'turns_to_resolution',
      'answer_specificity'
    ]);

    const byId = new Map(report.scenarios.map((scenario) => [scenario.scenario.id, scenario]));

    expect(byId.get('bug-fix')?.scenario.primaryMetric.status).toBe('pending_manual');
    expect(byId.get('cross-file-debug')?.scenario.primaryMetric.status).toBe('measured');
    expect(byId.get('architecture-question')?.scenario.primaryMetric.status).toBe('pending_manual');
    expect(byId.get('follow-up-task')?.scenario.primaryMetric.status).toBe('measured');
    expect(byId.get('cold-start')?.scenario.primaryMetric.status).toBe('measured');

    expect((byId.get('cross-file-debug')?.pipeline.metrics.fileHitPrecision ?? 0)).toBeGreaterThan(
      byId.get('cross-file-debug')?.baseline.metrics.fileHitPrecision ?? 0
    );
    expect((byId.get('architecture-question')?.pipeline.metrics.fileHitRecall ?? 0)).toBeGreaterThan(0);
    const followUpBaselineTokens = byId.get('follow-up-task')?.baseline.metrics.tokensSent ?? 0;
    const followUpPipelineTokens = byId.get('follow-up-task')?.pipeline.metrics.tokensSent ?? 0;
    if (followUpBaselineTokens > 0) {
      expect(followUpPipelineTokens).toBeLessThan(followUpBaselineTokens);
    } else {
      expect(followUpPipelineTokens).toBeGreaterThan(0);
    }
    expect(byId.get('cold-start')?.pipeline.returnedFiles).toContain('CODEX.md');
    expect(byId.get('bug-fix')?.pipeline.traceId).toBeDefined();
  });
});
