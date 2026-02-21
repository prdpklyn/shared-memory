import type Database from 'better-sqlite3';
declare function resolveMigrationDirectory(candidates?: string[]): string;
declare function splitSqlStatements(sql: string): string[];
declare function isVssUnsupportedError(statement: string, error: unknown): boolean;
export declare function runMigrations(db: Database.Database): void;
export declare const __internal: Readonly<{
    splitSqlStatements: typeof splitSqlStatements;
    isVssUnsupportedError: typeof isVssUnsupportedError;
    resolveMigrationDirectory: typeof resolveMigrationDirectory;
}>;
export {};
