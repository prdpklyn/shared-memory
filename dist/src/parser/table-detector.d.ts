export interface DetectedTable {
    headers: string[];
    rows: string[][];
    title?: string;
    source: 'markdown' | 'kv_pairs' | 'bullets' | 'definitions';
}
export declare const detectTables: (content: string) => DetectedTable[];
export declare const tableToTOON: (table: DetectedTable) => string;
