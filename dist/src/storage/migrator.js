import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const MIGRATION_TABLE = '_migrations';
function resolveMigrationDirectory(candidates) {
    const searchPaths = candidates ?? [
        join(dirname(fileURLToPath(import.meta.url)), 'migrations'),
        join(process.cwd(), 'src', 'storage', 'migrations')
    ];
    for (const path of searchPaths) {
        if (existsSync(path)) {
            return path;
        }
    }
    throw new Error(`Migration directory not found. Tried: ${searchPaths.join(', ')}`);
}
function splitSqlStatements(sql) {
    return sql
        .split(';')
        .map((statement) => statement.trim())
        .filter((statement) => statement.length > 0);
}
function isVssUnsupportedError(statement, error) {
    if (!(error instanceof Error)) {
        return false;
    }
    const normalizedStatement = statement.toLowerCase();
    const isVssStatement = normalizedStatement.includes('create virtual table')
        && normalizedStatement.includes('vss_chunks')
        && normalizedStatement.includes('vss0');
    if (!isVssStatement) {
        return false;
    }
    const message = error.message.toLowerCase();
    return message.includes('no such module')
        || message.includes('vss0')
        || message.includes('unable to open')
        || message.includes('not authorized');
}
function ensureMigrationsTable(db) {
    db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);
}
function getAppliedMigrations(db) {
    const rows = db.prepare(`SELECT name FROM ${MIGRATION_TABLE} ORDER BY name ASC`).all();
    return new Set(rows.map((row) => row.name));
}
function applyMigration(db, name, sql) {
    const statements = splitSqlStatements(sql);
    const now = new Date().toISOString();
    const apply = db.transaction(() => {
        for (const statement of statements) {
            try {
                db.prepare(statement).run();
            }
            catch (error) {
                if (isVssUnsupportedError(statement, error)) {
                    db.prepare(`
            CREATE TABLE IF NOT EXISTS vss_chunks (
              rowid INTEGER PRIMARY KEY,
              embedding TEXT NOT NULL
            )
            `).run();
                    continue;
                }
                throw error;
            }
        }
        db.prepare(`INSERT INTO ${MIGRATION_TABLE} (name, applied_at) VALUES (?, ?)`).run(name, now);
    });
    apply();
}
export function runMigrations(db) {
    ensureMigrationsTable(db);
    const migrationDirectory = resolveMigrationDirectory();
    const migrationFiles = readdirSync(migrationDirectory)
        .filter((fileName) => fileName.endsWith('.sql'))
        .sort((left, right) => left.localeCompare(right));
    const appliedMigrations = getAppliedMigrations(db);
    for (const fileName of migrationFiles) {
        if (appliedMigrations.has(fileName)) {
            continue;
        }
        const migrationPath = join(migrationDirectory, fileName);
        const sql = readFileSync(migrationPath, 'utf8');
        applyMigration(db, fileName, sql);
    }
}
export const __internal = Object.freeze({
    splitSqlStatements,
    isVssUnsupportedError,
    resolveMigrationDirectory
});
//# sourceMappingURL=migrator.js.map