import type { LLMClient } from './llm-client.js';

export interface FidelityScore {
  score: number;
  questionCount: number;
  correctCount: number;
  mismatches: Array<{
    question: string;
    expected: string;
    actual: string;
  }>;
}

function normalizeText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toTokenFrequency(text: string): Map<string, number> {
  const map = new Map<string, number>();
  const normalized = normalizeText(text);
  if (!normalized) {
    return map;
  }

  const tokens = normalized.split(' ');
  for (const token of tokens) {
    const current = map.get(token) ?? 0;
    map.set(token, current + 1);
  }

  return map;
}

export function semanticSimilarity(left: string, right: string): number {
  const leftFreq = toTokenFrequency(left);
  const rightFreq = toTokenFrequency(right);

  if (leftFreq.size === 0 && rightFreq.size === 0) {
    return 1;
  }

  let dot = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;

  for (const value of leftFreq.values()) {
    leftMagnitude += value * value;
  }

  for (const value of rightFreq.values()) {
    rightMagnitude += value * value;
  }

  for (const [token, leftValue] of leftFreq.entries()) {
    const rightValue = rightFreq.get(token) ?? 0;
    dot += leftValue * rightValue;
  }

  if (leftMagnitude === 0 || rightMagnitude === 0) {
    return 0;
  }

  return dot / (Math.sqrt(leftMagnitude) * Math.sqrt(rightMagnitude));
}

function answersMatch(expected: string, actual: string): boolean {
  const normalizedExpected = normalizeText(expected);
  const normalizedActual = normalizeText(actual);

  if (!normalizedExpected || !normalizedActual) {
    return normalizedExpected === normalizedActual;
  }

  if (normalizedExpected === normalizedActual) {
    return true;
  }

  return semanticSimilarity(normalizedExpected, normalizedActual) > 0.8;
}

export class FidelityValidator {
  private readonly llmClient: LLMClient;

  public constructor(llmClient: LLMClient) {
    this.llmClient = llmClient;
  }

  public async validate(
    original: string,
    compressed: string,
    questionCount = 10
  ): Promise<FidelityScore> {
    if (!original.trim()) {
      return {
        score: 0,
        questionCount: 0,
        correctCount: 0,
        mismatches: []
      };
    }

    const questions = await this.llmClient.generateQuestions(original, questionCount);

    if (questions.length === 0) {
      return {
        score: 0,
        questionCount: 0,
        correctCount: 0,
        mismatches: []
      };
    }

    const answerPairs = await Promise.all(
      questions.map(async (question) => {
        const [actual, expected] = await Promise.all([
          this.llmClient.answerFromContext(question, compressed),
          this.llmClient.answerFromContext(question, original)
        ]);

        return {
          question,
          expected,
          actual
        };
      })
    );

    const mismatches: FidelityScore['mismatches'] = [];
    let correctCount = 0;

    for (const pair of answerPairs) {
      if (answersMatch(pair.expected, pair.actual)) {
        correctCount += 1;
      } else {
        mismatches.push(pair);
      }
    }

    return {
      score: correctCount / answerPairs.length,
      questionCount: answerPairs.length,
      correctCount,
      mismatches
    };
  }

  public async validateBatch(
    pairs: Array<{
      original: string;
      compressed: string;
    }>
  ): Promise<FidelityScore[]> {
    return Promise.all(
      pairs.map((pair) => this.validate(pair.original, pair.compressed))
    );
  }
}
