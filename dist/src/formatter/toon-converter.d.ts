export declare function isUniformArray(data: unknown[]): boolean;
export declare function toTOON(data: Record<string, unknown>[], options?: {
    cardinality?: boolean;
}): string;
export declare function fromTOON(toon: string): Record<string, unknown>[];
