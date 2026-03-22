import { describe, expect, it } from 'vitest';

import type { LLMClient } from '../../../src/compression/llm-client.js';
import { CostRouter, RoutedLLMClient } from '../../../src/pipeline/cost-router.js';

function createClient(label: string): LLMClient {
  return {
    async compress() {
      return `${label}-compress`;
    },
    async generateQuestions(_content: string, count: number) {
      return Array.from({ length: count }, (_, index) => `${label}-q${index + 1}`);
    },
    async answerFromContext() {
      return `${label}-answer`;
    },
    async generateEmbedding() {
      return [label.length];
    }
  };
}

describe('CostRouter', () => {
  it('prefers local embeddings and cloud reasoning when both clients exist', () => {
    const router = new CostRouter({
      hasLocalClient: true,
      hasCloudClient: true,
      preferLocalCompression: true,
      fidelityThreshold: 0.85
    });

    expect(router.routeOperation('embedding').target).toBe('local');
    expect(router.routeOperation('compression').target).toBe('local');
    expect(router.routeOperation('question_generation').target).toBe('cloud');
    expect(router.routeOperation('answering').target).toBe('cloud');
  });

  it('switches compression to cloud after low fidelity is recorded', () => {
    const router = new CostRouter({
      hasLocalClient: true,
      hasCloudClient: true,
      preferLocalCompression: true,
      fidelityThreshold: 0.85
    });

    expect(router.routeOperation('compression').target).toBe('local');

    router.recordFidelityScore(0.6);

    expect(router.routeOperation('compression').target).toBe('cloud');
    expect(router.getStats().lastFidelityScore).toBe(0.6);
  });
});

describe('RoutedLLMClient', () => {
  it('routes each operation through the selected provider', async () => {
    const router = new CostRouter({
      hasLocalClient: true,
      hasCloudClient: true,
      preferLocalCompression: true
    });
    const client = new RoutedLLMClient({
      router,
      localClient: createClient('local'),
      cloudClient: createClient('cloud')
    });

    await expect(client.generateEmbedding('alpha')).resolves.toEqual([5]);
    await expect(client.generateQuestions('alpha', 1)).resolves.toEqual(['cloud-q1']);
    await expect(client.answerFromContext('what', 'context')).resolves.toBe('cloud-answer');
    await expect(client.compress('alpha', 'profile')).resolves.toBe('local-compress');

    const stats = router.getStats();
    expect(stats.operationCounts.embedding).toBe(1);
    expect(stats.operationCounts.question_generation).toBe(1);
    expect(stats.operationCounts.answering).toBe(1);
    expect(stats.operationCounts.compression).toBe(1);
  });

  it('falls back to the available client and records fallback usage', async () => {
    const router = new CostRouter({
      hasLocalClient: false,
      hasCloudClient: true
    });
    const client = new RoutedLLMClient({
      router,
      cloudClient: createClient('cloud')
    });

    await expect(client.generateEmbedding('alpha')).resolves.toEqual([5]);

    const stats = router.getStats();
    expect(stats.operationCounts.embedding).toBe(1);
    expect(stats.fallbackCounts.embedding).toBe(0);
    expect(stats.currentDecisions.embedding).toBe('cloud');
  });
});
