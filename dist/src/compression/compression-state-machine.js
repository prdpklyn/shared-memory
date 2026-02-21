import { VALID_TRANSITIONS } from '../core/types.js';
export class InvalidTransitionError extends Error {
    from;
    to;
    reason;
    constructor(from, to, reason) {
        super(`Invalid compression transition: ${from} -> ${to}. ${reason}`);
        this.name = 'InvalidTransitionError';
        this.from = from;
        this.to = to;
        this.reason = reason;
    }
}
export function transition(chunk, to) {
    const from = chunk.compressionStatus;
    const candidate = VALID_TRANSITIONS.find((transitionRule) => transitionRule.from === from && transitionRule.to === to);
    if (!candidate) {
        throw new InvalidTransitionError(from, to, 'Transition is not defined in VALID_TRANSITIONS.');
    }
    if (candidate.guard && !candidate.guard(chunk)) {
        throw new InvalidTransitionError(from, to, 'Transition guard rejected this chunk state.');
    }
    return to;
}
export function getValidNextStates(status) {
    return VALID_TRANSITIONS
        .filter((transitionRule) => transitionRule.from === status)
        .map((transitionRule) => transitionRule.to);
}
//# sourceMappingURL=compression-state-machine.js.map