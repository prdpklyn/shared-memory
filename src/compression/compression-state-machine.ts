import { VALID_TRANSITIONS, type CompressionStatus, type MemoryChunk } from '../core/types.js';

export class InvalidTransitionError extends Error {
  public readonly from: CompressionStatus;
  public readonly to: CompressionStatus;
  public readonly reason: string;

  public constructor(from: CompressionStatus, to: CompressionStatus, reason: string) {
    super(`Invalid compression transition: ${from} -> ${to}. ${reason}`);
    this.name = 'InvalidTransitionError';
    this.from = from;
    this.to = to;
    this.reason = reason;
  }
}

export function transition(chunk: MemoryChunk, to: CompressionStatus): CompressionStatus {
  const from = chunk.compressionStatus;
  const candidate = VALID_TRANSITIONS.find(
    (transitionRule) => transitionRule.from === from && transitionRule.to === to
  );

  if (!candidate) {
    throw new InvalidTransitionError(from, to, 'Transition is not defined in VALID_TRANSITIONS.');
  }

  if (candidate.guard && !candidate.guard(chunk)) {
    throw new InvalidTransitionError(from, to, 'Transition guard rejected this chunk state.');
  }

  return to;
}

export function getValidNextStates(status: CompressionStatus): CompressionStatus[] {
  return VALID_TRANSITIONS
    .filter((transitionRule) => transitionRule.from === status)
    .map((transitionRule) => transitionRule.to);
}
