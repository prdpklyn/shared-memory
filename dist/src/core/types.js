export const MEMORY_TYPES = ['profile', 'project', 'conversation', 'knowledge'];
export const TIERS = [0, 1, 2];
export const COMPRESSION_STATUSES = ['pending', 'compressing', 'complete', 'retry_wait', 'failed'];
export const EMBEDDING_STATUSES = ['pending', 'complete', 'failed'];
export const SEMANTIC_CLUSTERS = [
    'ARCHITECTURE',
    'WORKFLOWS',
    'TOOLS',
    'PATTERNS',
    'EXAMPLES',
    'REFERENCE',
    'PERSONAL',
    'PROJECTS',
    'DECISIONS'
];
export const VALID_TRANSITIONS = [
    { from: 'pending', to: 'compressing' },
    { from: 'compressing', to: 'complete' },
    {
        from: 'compressing',
        to: 'retry_wait',
        guard: (chunk) => chunk.compressionRetries < 3
    },
    {
        from: 'compressing',
        to: 'failed',
        guard: (chunk) => chunk.compressionRetries >= 3
    },
    { from: 'retry_wait', to: 'pending' }
];
export const UPDATE_SEMANTICS = ['merge', 'append', 'summarize', 'immutable'];
//# sourceMappingURL=types.js.map