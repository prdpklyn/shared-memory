export declare const YAML_SERIALIZATION_CONFIG: Readonly<{
    indent: 2;
    lineWidth: 120;
    minContentWidth: 80;
}>;
export declare const YAML_DEFAULT_CONFIG: Readonly<{
    indent: 2;
    lineWidth: 120;
}>;
export declare function abbreviateKeys(obj: Record<string, unknown>): Record<string, unknown>;
export declare function serializeYAML(data: unknown): string;
export declare function formatForStorage(data: Record<string, unknown>): string;
